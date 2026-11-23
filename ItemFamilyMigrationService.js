'use strict';

const crypto = require('node:crypto');
const ItemCatalogue = require('./ItemCatalogue.js');
const CanonicalItemFamilyService = require('./CanonicalItemFamilyService.js');
const Thing = require('./Thing.js');
const Utils = require('./Utils.js');

const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const normalized = value => String(value || '').trim().normalize('NFC').toLowerCase();
const rarityKey = value => Thing.normalizeRarityKey(value);
const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
const equal = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
const digest = value => crypto.createHash('sha256').update(JSON.stringify(ordered(value))).digest('hex');
const children = node => Array.from(node.childNodes || []).filter(child => child.nodeType === 1);
const records = things => {
    const values = things instanceof Map ? [...things.values()] : Array.isArray(things) ? things : null;
    if (!values) throw new TypeError('Item migration requires an array or Map of real Things.');
    return values.map(thing => clone(typeof thing?.toJSON === 'function' ? thing.toJSON() : thing));
};
const fail = (field, message, fix, cause) => {
    const error = new Error(`${field}: ${message}${fix ? ` ${fix}` : ''}`, cause ? { cause } : undefined);
    error.field = field; error.fix = fix;
    throw error;
};
const stale = (field, message, fix, cause) => {
    try { fail(field, message, fix, cause); }
    catch (error) { error.code = 'ITEM_MIGRATION_STALE_DRAFT'; throw error; }
};
const issue = (field, message, fix, extra = {}) => ({ field, message, fix, ...extra });
const holderKey = holder => `${holder.type}:${holder.id}`;
const displayPath = path => path.reduce((text, segment) => typeof segment === 'number'
    ? `${text}[${segment}]` : `${text ? text + '.' : ''}${segment}`, '');
const memberId = member => member.thingId;
const itemCount = thing => {
    const count = thing.count === undefined ? 1 : thing.count;
    if (!Number.isSafeInteger(count) || count < 0) fail(`things.${thing.id}.count`, 'Count must be a nonnegative safe integer.', 'Repair this stack before reviewing it.');
    return count;
};
const boundFamilyId = thing => thing.metadata?.itemFamilyId || thing.itemFamilyId || null;
const freeze = value => {
    if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
};
const sourceSnapshot = source => ({
    members: clone(source.members), families: clone(source.families),
    ...(source.skippedMembers?.length ? { skippedMembers: clone(source.skippedMembers) } : {}),
    gameEpoch: source.gameEpoch ?? null,
    sourceSaveFingerprint: source.sourceSaveFingerprint ?? null
});
const verifiedSourceSnapshot = draft => {
    const source = draft?.source;
    if (!source || !Array.isArray(source.members) || !Array.isArray(source.families)) {
        stale('draft.source', 'The saved review has no complete source snapshot.', 'Resume a complete saved review before applying choices.');
    }
    const allowed = new Set(['members', 'families', 'skippedMembers', 'gameEpoch', 'sourceSaveFingerprint', 'sourceFingerprint']);
    if (Object.keys(source).some(key => !allowed.has(key))
        || (source.sourceFingerprint !== undefined && source.sourceFingerprint !== draft.sourceFingerprint)) {
        stale('draft.sourceFingerprint', 'The saved review contains unrecognized or mismatched derived source data.', 'Do not bless a modified review source.');
    }
    const canonical = sourceSnapshot(source);
    if (digest(canonical) !== draft.sourceFingerprint
        || digest({ members: canonical.members, families: canonical.families,
            ...(canonical.skippedMembers ? { skippedMembers: canonical.skippedMembers } : {}),
            gameEpoch: null, sourceSaveFingerprint: null }) !== draft.sourceSaveFingerprint) {
        stale('draft.sourceFingerprint', 'The persisted review source does not match its original fingerprints.', 'Do not rebase a modified or incomplete review draft.');
    }
    return canonical;
};

function physicalProtection(thing) {
    if (!itemCount(thing)) return 'A zero-count record cannot be physically consolidated.';
    if (thing.isEquipped || thing.equippedSlot || thing.metadata?.equippedSlot || thing.metadata?.isEquipped) return 'Equipped items remain separate; unequip explicitly before physical consolidation.';
    if (thing.chargePool) return 'Charged items retain their individual charge pools.';
    if (thing.isContainer || thing.metadata?.isContainer || thing.containedThingIds?.length || thing.containerContents?.length) return 'Containers retain their individual identity and contents.';
    if (thing.moduleInstalledOnItemId || thing.metadata?.moduleInstalledOnItemId) return 'Installed modules retain their host link.';
    if (thing.installedModuleIds?.length || thing.metadata?.installedModuleIds?.length) return 'Items with installed modules retain their module links.';
    if ((thing.statusEffects || []).some(effect => effect?.duration !== -1)) return 'Temporary item effects retain their individual state.';
    return null;
}

function rawBonuses(thing) {
    const raw = thing.unscaledAttributeBonuses ?? thing.metadata?.unscaledAttributeBonuses;
    return Array.isArray(raw) ? clone(raw) : null;
}

function normalizeOptionalDesignFields(value) {
    // Native canonical materialization writes null for these absent metadata
    // fields, while older Things may omit them or retain blank properties.
    // Normalize only their comparison projection, never the saved blueprint.
    if (value.weight === null || value.weight === undefined) delete value.weight;
    if (value.properties === null || value.properties === undefined
        || (typeof value.properties === 'string' && !value.properties.trim())) delete value.properties;
    return value;
}

function designProjection(thing, catalogue) {
    const value = clone(catalogue.blueprintFrom(thing));
    if (!value) return null;
    if (value.rarity !== undefined) value.rarity = rarityKey(value.rarity);
    for (const field of ['name', 'description', 'shortDescription', 'level', 'relativeLevel', 'value']) delete value[field];
    if (thing.flags !== undefined) value.flags = clone(thing.flags);
    const raw = rawBonuses(thing);
    if (raw) { value.attributeBonuses = raw; value.unscaledAttributeBonuses = raw; }
    return normalizeOptionalDesignFields(value);
}

function automaticBaseProjection(thing, catalogue) {
    const base = clone(catalogue.blueprintFrom(thing, { normalizeGroupedNumbers: false }));
    if (!base) return null;
    delete base.value;
    if (base.rarity !== undefined) base.rarity = rarityKey(base.rarity);
    for (const [field, value] of Object.entries(base)) {
        if (value === null || value === undefined || (field === 'relativeLevel' && value === 0)) delete base[field];
    }
    return normalizeOptionalDesignFields(base);
}

function templateFrom(thing, { families, catalogue }) {
    const raw = rawBonuses(thing);
    const family = families.find(value => value.id === boundFamilyId(thing));
    const variant = family?.variants.find(value => value.rarity === rarityKey(thing.rarity));
    // A saved canonical link can establish the original raw template. Unbound
    // observations never reverse rounded scaling or infer an initial charge.
    if (!raw && variant) return clone(variant);
    if (!raw) return null;
    const blueprint = clone(catalogue.blueprintFrom(thing));
    if (thing.chargePool && thing.chargePool.initialAmount === undefined) {
        const structural = pool => {
            const copy = clone(pool); if (!copy) return null;
            delete copy.amount; delete copy.initialAmount; return copy;
        };
        if (!variant?.chargePool || !equal(structural(thing.chargePool), structural(variant.chargePool))) return null;
        blueprint.chargePool = { ...structural(thing.chargePool), initialAmount: variant.chargePool.initialAmount };
    }
    if (!blueprint) return null;
    const template = { ...blueprint, name: thing.name, itemOrScenery: 'item', rarity: rarityKey(thing.rarity),
        type: thing.itemTypeDetail ?? blueprint.type, unscaledAttributeBonuses: raw, attributeBonuses: raw };
    if (thing.flags !== undefined) template.flags = clone(thing.flags);
    for (const field of ['thingType', 'itemTypeDetail', 'level', 'relativeLevel']) delete template[field];
    return template;
}

function templateMechanics(template, catalogue = ItemCatalogue) {
    // Use the same native field/default/flag normalization that a real item
    // receives, but with a fixed detached ID and no raw-bonus scaling. This is
    // comparison only: the saved variant is never rewritten.
    const rarity = rarityKey(template.rarity);
    const family = { name: template.name, variants: [template] };
    const data = CanonicalItemFamilyService.materialize({ family, rarity,
        absoluteLevel: 1,
        instance: { id: 'migration_template_comparison', name: template.name,
            description: template.description, thingType: 'item', level: 1, count: 1 },
        scaleBonuses: bonuses => clone(bonuses), initializeValueAnchor: false });
    const thing = Thing.fromJSON(data, { register: false });
    const value = clone(catalogue.blueprintFrom(thing, { normalizeGroupedNumbers: false }));
    for (const field of ['name', 'description', 'shortDescription', 'level', 'relativeLevel', 'count', 'value']) delete value[field];
    // Catalogue.blueprintFrom deliberately omits flags. Native boolean flags
    // and arbitrary custom flags are still part of the immutable design.
    value.flags = [...(thing.toJSON().flags || [])].sort();
    return normalizeOptionalDesignFields(value);
}

function observedKeeperCandidate(source, keeper, rarity, catalogue, { forceContainer = false } = {}) {
    if (source.level !== keeper.level || rarityKey(source.rarity) !== rarityKey(keeper.rarity)) {
        fail(`things.${source.id}.rarity`, 'Observed keeper adoption requires the same absolute level and rarity.', 'Select a keeper from this exact review cohort.');
    }
    const observed = clone(catalogue.blueprintFrom(keeper, { normalizeGroupedNumbers: false }));
    const flags = Array.isArray(keeper.flags) ? clone(keeper.flags) : [];
    if (forceContainer && !flags.includes('container')) flags.push('container');
    const variant = { ...observed, name: keeper.name, description: keeper.description,
        itemOrScenery: 'item', type: keeper.itemTypeDetail, rarity,
        ...(flags.length ? { flags } : {}),
        ...(forceContainer ? { isContainer: true } : {}),
        // These are observed stats for this one level, never a raw family tier.
        unscaledAttributeBonuses: clone(keeper.attributeBonuses || []) };
    const candidate = CanonicalItemFamilyService.materialize({
        family: { name: keeper.name, variants: [variant] }, rarity,
        absoluteLevel: source.level, instance: source, scaleBonuses: bonuses => clone(bonuses), initializeValueAnchor: false
    });
    if (forceContainer) {
        candidate.isContainer = true;
        candidate.metadata ||= {};
        candidate.metadata.isContainer = true;
    }
    // There is no provable unscaled template or canonical family binding.
    delete candidate.unscaledAttributeBonuses;
    for (const field of ['unscaledAttributeBonuses', 'itemFamilyId', 'itemReuseFamilyName', 'itemReuseFingerprint']) {
        if (candidate.metadata) delete candidate.metadata[field];
    }
    return candidate;
}

function classifyGroups(groups, families, rarityDefinitions, catalogue = ItemCatalogue,
    { scaleBonuses = null, validateAutomaticCandidate = null, sourceMembers = [] } = {}) {
    const eligibleById = new Map(sourceMembers.map(member => [member.thingId, member]));
    const preserveWithReason = (sameName, reason) => {
        for (const group of sameName) {
            group.automaticPreserveReason = reason;
            group.issues.push(issue(`groups.${group.groupId}.automaticDisposition`,
                `Automatic normalization is skipped: ${reason}`,
                'The original item stays unchanged. Resolve the named saved field before a future canonical migration.',
                { blocksCommit: false, kind: 'automatic-incompatible' }));
        }
    };
    const byName = new Map();
    for (const group of groups) {
        group.requiresKeeperChoice = new Set(group.members.map(member => member.designFingerprint)).size > 1;
        group.automaticDisposition = group.requiresKeeperChoice ? null : 'preserve';
        delete group.automaticPreserveReason;
        group.issues = (group.issues || []).filter(value => value.kind !== 'automatic-incompatible');
        const key = normalized(group.originalName);
        if (!byName.has(key)) byName.set(key, []);
        byName.get(key).push(group);
    }
    const configured = rarityDefinitions.map(definition => definition.key);
    for (const [name, sameName] of byName) {
        // A name must have one provable raw design for every observed tier and
        // every intermediate tier before any cohort is normalized unattended.
        if (sameName.some(group => group.requiresKeeperChoice
            || group.members.some(member => !member.rawTemplate))) continue;
        const matching = families.filter(family => normalized(family.name) === name);
        if (matching.length > 1) continue;
        const templates = new Map((matching[0]?.variants || []).map(variant => [variant.rarity, variant]));
        let compatible = true;
        let templateFailure = null;
        for (const group of sameName) for (const member of group.members) {
            const prior = templates.get(group.rarity);
            if (prior) {
                try {
                    if (!equal(templateMechanics(prior, catalogue), templateMechanics(member.rawTemplate, catalogue))) compatible = false;
                } catch (cause) {
                    if (cause instanceof TypeError || cause instanceof ReferenceError || cause instanceof RangeError) throw cause;
                    templateFailure = `things.${member.thingId}.rawTemplate: ${cause.message}`;
                    compatible = false;
                }
            } else templates.set(group.rarity, member.rawTemplate);
        }
        if (templateFailure) { preserveWithReason(sameName, templateFailure); continue; }
        const indices = [...templates.keys()].map(rarity => configured.indexOf(rarity));
        if (!compatible || !indices.length || indices.some(index => index < 0)) continue;
        for (let index = Math.min(...indices); index <= Math.max(...indices); index++) {
            if (!templates.has(configured[index])) compatible = false;
        }
        if (!compatible) continue;
        if (scaleBonuses && validateAutomaticCandidate) {
            const family = require('./ItemValueService.js').withFamilyAnchors({ name: matching[0]?.name || sameName[0].originalName,
                variants: [...templates.values()], ...(matching[0]?.valueAnchors ? { valueAnchors: matching[0].valueAnchors } : {}) },
                sameName.flatMap(group => group.members.map(member => member.thing)));
            for (const group of sameName) {
                for (const member of group.members) {
                    try {
                        const candidate = CanonicalItemFamilyService.materialize({ family,
                            rarity: group.rarity, absoluteLevel: member.thing.level,
                            instance: member.thing, scaleBonuses });
                        if (!equal(automaticBaseProjection(member.thing, catalogue), automaticBaseProjection(candidate, catalogue))) {
                            fail(`things.${member.thingId}.canonicalBase`,
                                'Automatic family adoption would change the observed intrinsic design.',
                                'Keep this item unchanged until its canonical design is explicitly reviewed.');
                        }
                        assertStateRetention(member.thing, candidate, eligibleById);
                        validateAutomaticCandidate(candidate, member.thing);
                    } catch (cause) {
                        if (cause instanceof TypeError || cause instanceof ReferenceError || cause instanceof RangeError) throw cause;
                        // Automatic adoption is optional. Keep the saved item
                        // untouched when its current setting cannot validate it.
                        group.automaticPreserveReason = `${cause?.field || `things.${member.thingId}.canonicalState`}: ${cause?.message || String(cause)}`;
                        break;
                    }
                }
            }
            // One canonical family name must not have a partly adopted,
            // unreviewed set of tiers. Keep the whole name intact.
            if (sameName.some(group => group.automaticPreserveReason)) {
                const reason = sameName.find(group => group.automaticPreserveReason).automaticPreserveReason;
                preserveWithReason(sameName, reason);
                continue;
            }
        }
        for (const group of sameName) group.automaticDisposition = 'canonicalize';
    }
    return groups;
}

function sourceState({ things, families, resolveHolder, rarityDefinitions, catalogue = ItemCatalogue,
    gameEpoch = null, sourceSaveFingerprint = null }) {
    if (typeof resolveHolder !== 'function') throw new TypeError('Item migration requires authoritative resolveHolder(thing).');
    const originalRecords = things instanceof Map ? [...things.values()] : things;
    const originalById = new Map((Array.isArray(originalRecords) ? originalRecords : []).map(thing => [thing?.id, thing]));
    const sourceThings = records(things).filter(thing => thing?.thingType === 'item').sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const seen = new Set();
    const members = [];
    const skippedMembers = [];
    const skipInvalid = (thing, field, reason, fix) => {
        skippedMembers.push({ thingId: thing.id, thing, kind: 'legacy-invalid', matchCount: null,
            field: `things.${thing.id}.${field}`, reason, fix });
    };
    for (const thing of sourceThings) {
        if (typeof thing.id !== 'string' || !thing.id || seen.has(thing.id)) fail('things.id', 'Each item needs a unique existing Thing ID.', 'Restore distinct saved records before reviewing.');
        seen.add(thing.id);
        const holder = resolveHolder(originalById.get(thing.id));
        if (holder?.ignored === true) {
            if (!['unplaced', 'ambiguous'].includes(holder.kind) || !Number.isSafeInteger(holder.matchCount)
                || (holder.kind === 'unplaced' && holder.matchCount !== 0)
                || (holder.kind === 'ambiguous' && holder.matchCount < 2)) {
                fail(`things.${thing.id}.holder`, 'The migration holder resolver returned an invalid skip classification.', 'Use unplaced with zero real holders or ambiguous with at least two real holders.');
            }
            skippedMembers.push({ thingId: thing.id, thing,
                kind: holder.kind, matchCount: holder.matchCount, field: `things.${thing.id}.holder`,
                reason: holder.reason || `Thing ${thing.id} has no unique real holder and remains unchanged.`,
                fix: 'Leave this saved record unchanged until its real holder membership is resolved.' });
            continue;
        }
        if (!holder || !['player', 'npc', 'barter', 'container', 'location'].includes(holder.type) || typeof holder.id !== 'string' || !holder.id) {
            fail(`things.${thing.id}.holder`, 'The real holder cannot be resolved unambiguously.', 'Resolve holder membership before creating or applying a review draft.');
        }
        if (typeof thing.name !== 'string' || !thing.name.trim()) {
            skipInvalid(thing, 'name', 'This saved item has no usable name; migration leaves it unchanged.', 'Resolve its name explicitly before canonical migration.');
            continue;
        }
        if (typeof thing.description !== 'string' || !thing.description.trim()) {
            skipInvalid(thing, 'description', 'This saved item has no usable description; migration leaves it unchanged.', 'Resolve its description explicitly before canonical migration.');
            continue;
        }
        if (!Number.isInteger(thing.level) || thing.level < 1) {
            skipInvalid(thing, 'level', 'This saved item has no positive absolute level; migration leaves it unchanged.', 'Resolve its absolute level from an authoritative source before canonical migration.');
            continue;
        }
        if (!Number.isSafeInteger(thing.count) || thing.count < 0) {
            skipInvalid(thing, 'count', 'This saved item has no usable nonnegative stack count; migration leaves it unchanged.', 'Resolve its exact quantity before canonical migration.');
            continue;
        }
        const rarity = rarityKey(thing.rarity);
        if (!rarityDefinitions?.some(value => value.key === rarity)) {
            skipInvalid(thing, 'rarity', `This saved item has unconfigured rarity ${String(thing.rarity)}; migration leaves it unchanged.`, 'Select an explicit configured rarity before canonical migration.');
            continue;
        }
        try { catalogue.blueprintFrom(thing); }
        catch (cause) {
            if (cause?.code !== 'ITEM_BLUEPRINT_INVALID') throw cause;
            skipInvalid(thing, cause.field || 'canonicalBase',
                `This saved item cannot form a canonical blueprint: ${cause.message}`,
                cause.fix || 'Resolve the named saved field before canonical migration.');
            continue;
        }
        members.push({ thingId: thing.id, thing, holder: clone(holder) });
    }
    const snapshot = { members, families: clone(families || []),
        ...(skippedMembers.length ? { skippedMembers } : {}), gameEpoch, sourceSaveFingerprint };
    return { ...snapshot, sourceFingerprint: digest(snapshot) };
}

function reservations(draft) {
    const result = new Map(draft.protectedNames.map(name => [normalized(name), null]));
    for (const candidate of draft.renameCandidates) if (candidate.proposedName) result.set(normalized(candidate.proposedName), candidate.thingId);
    return result;
}

function refreshArtConflicts(draft) {
    const priorChoices = new Map([...(draft.artSelections || []), ...(draft.artConflicts || []).filter(conflict => conflict.selectedImageId)]
        .map(choice => [JSON.stringify([normalized(choice.familyName), rarityKey(choice.rarity)]), choice.selectedImageId || choice.imageId]));
    const renamedIds = new Set(draft.renameCandidates.map(candidate => candidate.thingId));
    const byFamily = new Map();
    for (const member of draft.source.members) {
        if (renamedIds.has(member.thingId) || !member.thing.imageId) continue;
        const rarity = rarityKey(member.thing.rarity);
        const key = JSON.stringify([normalized(member.thing.name), rarity]);
        let conflict = byFamily.get(key);
        if (!conflict) { conflict = { familyName: member.thing.name, rarity, selectedImageId: null, choices: [] }; byFamily.set(key, conflict); }
        if (!conflict.choices.some(choice => choice.imageId === member.thing.imageId)) conflict.choices.push({ imageId: member.thing.imageId, thing: clone(member.thing) });
    }
    draft.artConflicts = [...byFamily.entries()].filter(([, conflict]) => conflict.choices.length > 1
        && !draft.source.families.find(family => normalized(family.name) === normalized(conflict.familyName))?.imageByRarity?.[conflict.rarity])
        .map(([key, conflict]) => ({ ...conflict, selectedImageId: conflict.choices.some(choice => choice.imageId === priorChoices.get(key)) ? priorChoices.get(key) : null }));
}

function refreshReady(draft) {
    refreshArtConflicts(draft);
    draft.reservedNames = draft.renameCandidates.filter(value => value.proposedName).map(value => value.proposedName);
    for (const group of draft.groups) {
        group.allLocked = group.members.every(member => member.locked);
        for (const member of group.members) member.proposedName = draft.renameCandidates.find(value => value.thingId === member.thingId)?.proposedName || null;
    }
    draft.readyToCommit = draft.groups.every(group => !group.requiresKeeperChoice || group.allLocked || group.keeperThingId)
        && draft.renameCandidates.every(candidate => candidate.proposedName)
        && draft.artConflicts.every(conflict => conflict.selectedImageId)
        && !draft.blockingIssues.some(value => value.blocksCommit !== false);
    draft.updatedAt = new Date().toISOString();
    return draft;
}

function refreshCandidates(draft) {
    const prior = new Map(draft.renameCandidates.map(candidate => [candidate.thingId, candidate]));
    const next = [];
    for (const group of draft.groups) {
        group.allLocked = group.members.every(member => member.locked);
        const keeper = group.members.find(member => member.thingId === group.keeperThingId);
        for (const member of group.members) {
            const old = prior.get(member.thingId);
            const retainedAutomaticRename = !group.requiresKeeperChoice && old
                && (old.proposedName || old.attempts > 0);
            if (!member.locked || (!group.requiresKeeperChoice && !retainedAutomaticRename)
                || (group.requiresKeeperChoice && !group.allLocked && keeper
                    && member.designFingerprint === keeper.designFingerprint)) continue;
            const contextFingerprint = digest({ thingId: member.thingId, locked: member.locked, designFingerprint: member.designFingerprint });
            next.push(old?.contextFingerprint === contextFingerprint ? { ...old, keeperThingId: group.keeperThingId } : {
                thingId: member.thingId, originalName: group.originalName, originalNameKey: normalized(group.originalName),
                groupId: group.groupId, thing: clone(member.thing), holder: clone(member.holder),
                keeperThingId: group.keeperThingId, contextFingerprint, attempts: 0,
                proposedName: null, unresolvedReason: 'A distinct canonical name has not been prepared.'
            });
        }
    }
    draft.renameCandidates = next;
    return refreshReady(draft);
}

function mergeState(thing) {
    const state = clone(thing);
    for (const field of ['id', 'count', 'createdAt', 'lastUpdated', 'imageId', 'imagePrompt']) delete state[field];
    if (state.metadata) {
        for (const field of ['count', 'createdAt', 'lastUpdated', 'imageId', 'imagePrompt']) delete state.metadata[field];
    }
    return state;
}

function assertStateRetention(before, candidate, byId) {
    for (const field of ['id', 'count', 'level', 'relativeLevel', 'containedThingIds', 'containerContents', 'installedModuleIds', 'moduleInstalledOnItemId', 'hiddenFromPlayer', 'discoveryDifficulty']) {
        const original = before[field];
        if (original !== undefined && !equal(original, candidate[field])) fail(`things.${before.id}.${field}`, 'Canonical replacement would change current instance state.', 'Resolve this state explicitly or choose a compatible keeper.');
    }
    const equipped = before.equippedSlot || before.metadata?.equippedSlot || before.isEquipped || before.metadata?.isEquipped;
    if (equipped && normalized(before.slot || before.metadata?.slot) !== normalized(candidate.slot || candidate.metadata?.slot)) fail(`things.${before.id}.equippedSlot`, 'The selected base uses a different equipment slot.', 'Unequip this item explicitly or choose a compatible keeper; it will not be silently detached.');
    for (const field of ['ownerId', 'ownerType', 'locationId', 'containerId', 'equippedSlot', 'isEquipped', 'moduleInstalledOnItemId', 'installedModuleIds']) {
        if (before.metadata?.[field] !== undefined && !equal(before.metadata[field], candidate.metadata?.[field])) fail(`things.${before.id}.metadata.${field}`, 'Canonical replacement would alter placement or dependent state.', 'Resolve this state explicitly or choose a compatible keeper.');
    }
    const temp = item => (item.statusEffects || []).filter(effect => effect?.duration !== -1);
    if (!equal(temp(before), temp(candidate))) fail(`things.${before.id}.statusEffects`, 'Temporary item effects would change.', 'Keep the original temporary effects or resolve them explicitly.');
    const moduleIds = before.installedModuleIds || before.metadata?.installedModuleIds || [];
    const slots = candidate.moduleSlots || candidate.metadata?.moduleSlots || [];
    const available = new Map();
    for (const slot of slots) available.set(slot.type, (available.get(slot.type) || 0) + 1);
    for (const moduleId of moduleIds) {
        const module = byId.get(moduleId)?.thing;
        const type = module?.moduleType || module?.metadata?.moduleType;
        if (!module || !type || !available.get(type)) fail(`things.${before.id}.installedModuleIds`, `Installed module ${moduleId} cannot be proven compatible with the selected base.`, 'Choose a keeper with sufficient matching module slots or resolve installation explicitly.');
        available.set(type, available.get(type) - 1);
    }
    const host = before.moduleInstalledOnItemId || before.metadata?.moduleInstalledOnItemId;
    if (host && normalized(before.moduleType || before.metadata?.moduleType) !== normalized(candidate.moduleType || candidate.metadata?.moduleType)) fail(`things.${before.id}.moduleType`, 'An installed module would change its host compatibility.', 'Choose a compatible keeper or explicitly resolve the installation.');
}

/** Pure reviewed migration: no live Thing, catalogue, model or save mutations. */
class ItemFamilyMigrationService {
    static audit({ things, families = ItemCatalogue.getFamilies(), rarityDefinitions, resolveHolder,
        catalogue = ItemCatalogue, gameEpoch = null, sourceSaveFingerprint = null,
        scaleBonuses = null, validateAutomaticCandidate = null } = {}) {
        if (!Array.isArray(rarityDefinitions) || !rarityDefinitions.length) throw new TypeError('Migration audit requires configured rarity definitions.');
        const state = sourceState({ things, families, resolveHolder, rarityDefinitions, catalogue,
            gameEpoch, sourceSaveFingerprint });
        const cohorts = new Map();
        const namesNeedingReview = new Set();
        for (const member of state.members) {
            const thing = member.thing;
            const rarity = rarityKey(thing.rarity);
            const nameKey = normalized(thing.name);
            const key = JSON.stringify([nameKey, thing.level, rarity]);
            let group = cohorts.get(key);
            if (!group) {
                group = { groupId: `item_migration_group_${cohorts.size + 1}`, originalName: thing.name,
                    level: thing.level, rarity, keeperThingId: null, allLocked: false, members: [], issues: [] };
                cohorts.set(key, group);
            }
            const reason = physicalProtection(thing);
            const template = templateFrom(thing, { families, catalogue });
            group.members.push({ ...member, locked: false, eligibleForPhysicalMerge: !reason, physicalMergeReason: reason,
                proposedName: null, designFingerprint: digest(designProjection(thing, catalogue)),
                rawTemplate: template, familyId: boundFamilyId(thing) });
            if (!boundFamilyId(thing) || !families.some(family => family.id === boundFamilyId(thing))) namesNeedingReview.add(nameKey);
            if (!template) group.issues.push(issue(`things.${thing.id}.rawTemplate`, 'The original unscaled template is unknown.', 'A nonconflicting record can remain unchanged. For competing designs, choose a keeper to copy its observed design at this exact level and rarity without creating a raw family, or lock a record for rename-only preservation.', { blocksCommit: false }));
        }
        for (const group of cohorts.values()) if (new Set(group.members.map(member => member.designFingerprint)).size > 1) namesNeedingReview.add(normalized(group.originalName));
        const groups = classifyGroups([...cohorts.values()].filter(group => namesNeedingReview.has(normalized(group.originalName))),
            families, rarityDefinitions, catalogue, { scaleBonuses, validateAutomaticCandidate,
                sourceMembers: state.members });
        const artGroups = new Map();
        for (const member of state.members) {
            if (!member.thing.imageId) continue;
            const rarity = rarityKey(member.thing.rarity);
            const key = JSON.stringify([normalized(member.thing.name), rarity]);
            let conflict = artGroups.get(key);
            if (!conflict) { conflict = { familyName: member.thing.name, rarity, selectedImageId: null, choices: [] }; artGroups.set(key, conflict); }
            if (!conflict.choices.some(choice => choice.imageId === member.thing.imageId)) conflict.choices.push({ imageId: member.thing.imageId, thing: clone(member.thing) });
        }
        const artConflicts = [...artGroups.values()].filter(conflict => conflict.choices.length > 1
            && !families.find(family => normalized(family.name) === normalized(conflict.familyName))?.imageByRarity?.[conflict.rarity]);
        const skippedItems = (state.skippedMembers || []).map(member => ({
            thingId: member.thingId, name: typeof member.thing.name === 'string' ? member.thing.name : null,
            kind: member.kind, matchCount: member.matchCount, field: member.field,
            reason: member.reason, fix: member.fix
        }));
        return { required: groups.some(group => group.requiresKeeperChoice || group.automaticDisposition === 'canonicalize') || artConflicts.length > 0, groups, artConflicts,
            skippedItems, blockingIssues: [], sourceFingerprint: state.sourceFingerprint, source: state,
            protectedNames: [...new Set([...state.members.map(member => member.thing.name),
                ...skippedItems.map(item => item.name).filter(Boolean), ...families.map(family => family.name)])],
            rarityDefinitions: clone(rarityDefinitions) };
    }

    static createDraft(audit, { id = 'item_migration_1', gameEpoch = audit?.source?.gameEpoch,
        sourceSaveFingerprint = audit?.source?.sourceSaveFingerprint } = {}) {
        if (!audit?.sourceFingerprint || !Array.isArray(audit.groups) || !Array.isArray(audit.source?.members)) throw new TypeError('Create a migration draft from a complete read-only audit.');
        if (typeof id !== 'string' || !id.trim()) throw new TypeError('Migration draft ID is required.');
        const now = new Date().toISOString();
        const source = sourceSnapshot({ ...audit.source, gameEpoch, sourceSaveFingerprint });
        return refreshCandidates({ id, version: 1, sourceFingerprint: digest(source),
            gameEpoch, sourceSaveFingerprint, source, createdAt: now, updatedAt: now,
            groups: clone(audit.groups), artConflicts: clone(audit.artConflicts || []), artSelections: [],
            blockingIssues: clone(audit.blockingIssues || []), protectedNames: clone(audit.protectedNames || []),
            rarityDefinitions: clone(audit.rarityDefinitions || []), renameCandidates: [], reservedNames: [],
            nameBatchStatus: 'not-started', nameFeedback: [], readyToCommit: false });
    }

    static reclassifyDraft(draft, { catalogue = ItemCatalogue, scaleBonuses = null,
        validateAutomaticCandidate = null } = {}) {
        const next = clone(draft);
        const namingById = new Map(next.renameCandidates.map(candidate => [candidate.thingId, candidate]));
        for (const group of next.groups) for (const member of group.members) {
            const priorContext = digest({ thingId: member.thingId, locked: member.locked, designFingerprint: member.designFingerprint });
            member.designFingerprint = digest(designProjection(member.thing, catalogue));
            const naming = namingById.get(member.thingId);
            // Fingerprints are derived comparison data. Carry accepted naming
            // work across normalization only when its original context matched.
            if (naming?.contextFingerprint === priorContext) {
                naming.contextFingerprint = digest({ thingId: member.thingId, locked: member.locked, designFingerprint: member.designFingerprint });
            }
        }
        classifyGroups(next.groups, next.source.families || [], next.rarityDefinitions || [], catalogue,
            { scaleBonuses, validateAutomaticCandidate, sourceMembers: next.source.members });
        return refreshCandidates(next);
    }

    static repairSourceSnapshot(draft) {
        const canonical = verifiedSourceSnapshot(draft);
        if (draft.source.sourceFingerprint === undefined) return draft;
        return { ...clone(draft), source: canonical };
    }

    static rebaseEpoch(draft, currentAudit) {
        const source = verifiedSourceSnapshot(draft);
        if (!equal(source.members, currentAudit?.source?.members)
            || !equal(source.skippedMembers || [], currentAudit?.source?.skippedMembers || [])
            || !equal(source.families, currentAudit?.source?.families)) {
            stale('draft.sourceFingerprint', 'Items or families changed during the runtime epoch transition.', 'Resume against the original unchanged source.');
        }
        const next = clone(draft);
        next.source = sourceSnapshot(currentAudit.source);
        next.sourceFingerprint = currentAudit.sourceFingerprint;
        next.gameEpoch = currentAudit.source.gameEpoch;
        next.sourceSaveFingerprint = currentAudit.source.sourceSaveFingerprint;
        return next;
    }

    static rebasePresentationChanges(draft, currentAudit) {
        if (!draft?.source?.members || !currentAudit?.source?.members) stale('draft.source', 'A complete saved review and current audit are required.', 'Refresh the current loaded review before continuing.');
        const verified = verifiedSourceSnapshot(draft);
        const previous = verified.members;
        const current = currentAudit.source.members;
        const previousSkipped = verified.skippedMembers || [];
        const currentSkipped = currentAudit.source.skippedMembers || [];
        const oldRecords = [...previous, ...previousSkipped].map(member => member.thing);
        const currentFamilies = currentAudit.source.families;
        const pricedFamilies = verified.families.map(family => {
            const currentFamily = currentFamilies.find(entry => entry.id === family.id);
            if (equal(family, currentFamily)) return clone(family);
            return require('./ItemValueService.js').withFamilyAnchors(family,
                oldRecords.filter(thing => boundFamilyId(thing) === family.id));
        });
        if (!equal(pricedFamilies, currentFamilies)
            || previous.length !== current.length || previousSkipped.length !== currentSkipped.length) {
            stale('draft.sourceFingerprint', 'The family catalogue or item roster changed during review.', 'Resume against the original unchanged source; only checked presentation completion or proven derived-price changes may be rebased.');
        }
        const missing = value => value === null || value === undefined
            || (typeof value === 'string' && !value.trim());
        const forwardPresentation = (before, after, field) => {
            if (equal(before, after)) return false;
            if (!missing(before) || typeof after !== 'string' || !after.trim()) {
                stale(field, 'A prior presentation value was replaced or the completed value is invalid.', 'Only an absent image, image prompt or short description may gain a nonblank generated value during review.');
            }
            return true;
        };
        const currentById = new Map([...current, ...currentSkipped].map(member => [member.thingId, member]));
        for (const before of [...previous, ...previousSkipped]) {
            const after = currentById.get(before.thingId);
            if (!after || !equal(before.holder, after.holder)
                || before.kind !== after.kind || before.matchCount !== after.matchCount) {
                stale(`things.${before.thingId}.holder`, 'The reviewed item or authoritative holder classification changed.', 'Refresh the review; presentation completion cannot change ownership.');
            }
            for (const field of ['imageId', 'imagePrompt', 'shortDescription']) {
                forwardPresentation(before.thing[field], after.thing[field], `things.${before.thingId}.${field}`);
                if (field !== 'shortDescription') {
                    forwardPresentation(before.thing.metadata?.[field], after.thing.metadata?.[field], `things.${before.thingId}.metadata.${field}`);
                }
            }
            const stable = thing => {
                const value = clone(thing);
                for (const field of ['imageId', 'imagePrompt', 'shortDescription', 'lastUpdated']) delete value[field];
                if (value.metadata && typeof value.metadata === 'object') {
                    for (const field of ['imageId', 'imagePrompt']) delete value.metadata[field];
                }
                if (!value.metadata || (typeof value.metadata === 'object' && !Object.keys(value.metadata).length)) delete value.metadata;
                return value;
            };
            let expectedThing = before.thing;
            if (!equal(stable(before.thing), stable(after.thing))) {
                const family = pricedFamilies.find(entry => entry.id === boundFamilyId(before.thing));
                const anchor = family?.valueAnchors?.[rarityKey(before.thing.rarity)] || before.thing.metadata?.itemValueAnchor;
                if (anchor && Number.isSafeInteger(before.thing.level) && before.thing.level >= 1) {
                    if (before.thing.metadata?.itemValueAnchor && family?.valueAnchors?.[rarityKey(before.thing.rarity)]
                        && !equal(before.thing.metadata.itemValueAnchor, anchor)) {
                        stale(`things.${before.thingId}.metadata.itemValueAnchor`, 'The old saved price anchor conflicts with its canonical family.', 'Preserve the original canonical price anchor before resuming review.');
                    }
                    expectedThing = clone(before.thing);
                    const fingerprint = expectedThing.metadata?.itemReuseFingerprint;
                    const blueprintFingerprint = thing => crypto.createHash('sha256')
                        .update(JSON.stringify(ItemCatalogue.blueprintFrom(thing))).digest('hex');
                    const matchingFingerprint = typeof fingerprint === 'string' && fingerprint === blueprintFingerprint(expectedThing);
                    require('./ItemValueService.js').applyAnchor(expectedThing, anchor);
                    if (matchingFingerprint) expectedThing.metadata.itemReuseFingerprint = blueprintFingerprint(expectedThing);
                    // Completing the short description before repricing makes the
                    // old marker stale, so native repricing deliberately retains it.
                    // Repricing first instead advances it; both orders are valid.
                    if (matchingFingerprint && !equal(before.thing.shortDescription, after.thing.shortDescription)
                        && after.thing.metadata?.itemReuseFingerprint === fingerprint) {
                        expectedThing.metadata.itemReuseFingerprint = fingerprint;
                    }
                }
            }
            if (!equal(stable(expectedThing), stable(after.thing))) {
                const field = Object.keys({ ...before.thing, ...after.thing }).find(key =>
                    !['imageId', 'imagePrompt', 'shortDescription', 'lastUpdated'].includes(key)
                    && !equal(before.thing[key], after.thing[key])) || 'state';
                stale(`things.${before.thingId}.${field}`, 'Saved item state changed beyond presentation completion or proven derived pricing.', 'Preserve the review for generated image/short-description completion or exact anchor-derived price changes; create a new review for mechanics, count or placement changes.');
            }
        }
        const next = clone(draft);
        next.source = sourceSnapshot(currentAudit.source);
        next.sourceFingerprint = currentAudit.sourceFingerprint;
        next.gameEpoch = currentAudit.source.gameEpoch;
        next.sourceSaveFingerprint = currentAudit.source.sourceSaveFingerprint;
        for (const group of next.groups) for (const member of group.members) {
            const priorContext = digest({ thingId: member.thingId, locked: member.locked, designFingerprint: member.designFingerprint });
            member.thing = clone(currentById.get(member.thingId).thing);
            member.designFingerprint = digest(designProjection(member.thing, ItemCatalogue));
            const naming = next.renameCandidates.find(candidate => candidate.thingId === member.thingId);
            if (naming?.contextFingerprint === priorContext) {
                naming.contextFingerprint = digest({ thingId: member.thingId, locked: member.locked, designFingerprint: member.designFingerprint });
            }
        }
        for (const candidate of next.renameCandidates) candidate.thing = clone(currentById.get(candidate.thingId).thing);
        return refreshCandidates(next);
    }

    static setKeeper(draft, groupId, keeperThingId) {
        const next = clone(draft);
        const group = next.groups.find(value => value.groupId === groupId);
        if (!group) fail('groupId', 'This cohort is not in the saved draft.', 'Refresh the review and choose an existing cohort.');
        if (keeperThingId === null) {
            // A partial review can be saved after the prior keeper is cleared.
            // Naming and final commit still require a resolved conflict cohort.
        } else if (!group.members.some(member => member.thingId === keeperThingId && !member.locked)) {
            fail(`groups.${groupId}.keeperThingId`, 'The keeper must be an unlocked member of this exact name, level and rarity cohort.', 'Unlock and choose a member of this cohort; another holder in the same cohort is allowed.');
        }
        group.keeperThingId = keeperThingId;
        return refreshCandidates(next);
    }

    static setLock(draft, thingId, locked) {
        if (typeof locked !== 'boolean') fail('locked', 'Lock state must be a boolean.', 'Provide true to lock or false to unlock.');
        const next = clone(draft);
        const group = next.groups.find(value => value.members.some(member => member.thingId === thingId));
        if (!group) fail('thingId', 'This original Thing is not in the saved review.', 'Refresh the review and select its exact existing ID.');
        const member = group.members.find(value => value.thingId === thingId);
        member.locked = locked;
        if (locked && group.keeperThingId === thingId) group.keeperThingId = null;
        next.renameCandidates = next.renameCandidates.filter(value => value.thingId !== thingId);
        return refreshCandidates(next);
    }

    static setArtChoice(draft, { familyName, rarity, imageId }) {
        const next = clone(draft);
        const selectedRarity = rarityKey(rarity);
        const conflict = next.artConflicts.find(value => normalized(value.familyName) === normalized(familyName) && value.rarity === selectedRarity);
        if (!conflict || !conflict.choices.some(choice => choice.imageId === imageId)) fail('imageId', 'Choose one of the existing conflicting images for this family and rarity.', 'Select an artwork card from the current review; files are preserved.');
        conflict.selectedImageId = imageId;
        next.artSelections = (next.artSelections || []).filter(value => normalized(value.familyName) !== normalized(familyName) || rarityKey(value.rarity) !== selectedRarity);
        next.artSelections.push({ familyName, rarity: selectedRarity, imageId });
        return refreshReady(next);
    }

    static planRenameBatches(draft, { targetSize = 30 } = {}) {
        if (!Number.isSafeInteger(targetSize) || targetSize < 1) throw new TypeError('Rename batch target must be a positive integer.');
        const unreviewed = draft.groups.find(group => group.requiresKeeperChoice && !group.allLocked && !group.keeperThingId);
        if (unreviewed) fail(`groups.${unreviewed.groupId}.keeperThingId`, 'This cohort has not been reviewed.', 'Select an unlocked keeper or lock every member before preparing names.');
        const byName = new Map();
        for (const candidate of draft.renameCandidates) {
            let group = byName.get(candidate.originalNameKey);
            if (!group) { group = []; byName.set(candidate.originalNameKey, group); }
            group.push(candidate);
        }
        const batches = []; let current = null;
        for (const [originalNameKey, allCandidates] of byName) {
            const unresolved = allCandidates.filter(candidate => !candidate.proposedName && candidate.attempts < 2);
            if (!unresolved.length) continue;
            if (current && current.candidateIds.length + unresolved.length > targetSize) { batches.push(current); current = null; }
            if (!current) current = { candidateIds: [], candidates: [], originalNameGroups: [], acceptedSiblings: [], reservedNames: [...draft.protectedNames, ...draft.reservedNames] };
            current.candidateIds.push(...unresolved.map(memberId)); current.candidates.push(...clone(unresolved));
            current.originalNameGroups.push({ originalNameKey, originalName: allCandidates[0].originalName,
                cohorts: clone(draft.groups.filter(group => normalized(group.originalName) === originalNameKey)),
                candidates: clone(allCandidates), unresolvedThingIds: unresolved.map(memberId) });
            current.acceptedSiblings.push(...clone(allCandidates.filter(candidate => candidate.proposedName)));
        }
        if (current) batches.push(current);
        return batches.map((batch, index) => ({ ...batch, batchId: `item_rename_batch_${index + 1}` }));
    }

    static prepareCommit(draft, { things, catalogue = ItemCatalogue, resolveHolder, referenceIndex,
        gameEpoch = null, sourceSaveFingerprint = null, scaleBonuses, validateCandidate = null } = {}) {
        const families = catalogue.getFamilies();
        const current = sourceState({ things, families, resolveHolder,
            rarityDefinitions: draft.rarityDefinitions, catalogue, gameEpoch, sourceSaveFingerprint });
        if (current.sourceFingerprint !== draft.sourceFingerprint) fail('draft.sourceFingerprint', 'The saved source, active game, holder ledger, mechanics, counts or family catalogue changed during review.', 'Resume against the original unchanged save or create a new review; no operations were prepared.');
        draft = this.reclassifyDraft(draft, { catalogue, scaleBonuses,
            validateAutomaticCandidate: validateCandidate });
        if (!draft.groups.every(group => group.members.every(member => typeof member.locked === 'boolean')
            && (!group.requiresKeeperChoice || group.members.every(member => member.locked)
                || group.members.some(member => member.thingId === group.keeperThingId && !member.locked)))) {
            fail('draft.groups', 'Every cohort needs an unlocked keeper or an all-locked rename-only disposition.', 'Choose an unlocked keeper within each exact name/level/rarity cohort, or lock every member.');
        }
        if (draft.renameCandidates.some(candidate => !candidate.proposedName)) fail('draft.renameCandidates', 'Some conflicting locked designs still have no accepted distinct name.', 'Complete the initial naming batch and its one correction attempt before committing.');
        if (draft.artConflicts.some(conflict => !conflict.selectedImageId)) fail('draft.artConflicts', 'Conflicting shared artwork requires an explicit choice.', 'Select one existing image for each listed family and rarity.');
        if (draft.blockingIssues.some(value => value.blocksCommit !== false)) fail('draft.blockingIssues', 'The review contains unresolved blocking issues.', 'Resolve the listed field-specific issues before committing.');
        const byId = new Map(current.members.map(member => [member.thingId, member]));
        const skippedIds = new Set((current.skippedMembers || []).map(member => member.thingId));
        const namespace = new Set([...current.members.map(member => normalized(member.thing.name)),
            ...(current.skippedMembers || []).map(member => normalized(member.thing.name)),
            ...families.map(family => normalized(family.name))]);
        const namingIds = new Set();
        for (const naming of draft.renameCandidates) {
            if (namingIds.has(naming.thingId)) fail('draft.renameCandidates.thingId', 'The same Thing has multiple rename candidates.', 'Resume a valid draft with one candidate per original record.');
            namingIds.add(naming.thingId);
            if (typeof naming.proposedName !== 'string' || !naming.proposedName.trim() || namespace.has(normalized(naming.proposedName))) fail(`draft.renameCandidates.${naming.thingId}.proposedName`, 'The proposed name is blank or collides with the current global namespace.', 'Prepare a distinct name using the remaining approved attempt or deterministic version suffix; keep accepted sibling names reserved.');
            namespace.add(normalized(naming.proposedName));
        }
        const operations = { normalize: [], rename: [], merge: [], art: [] };
        const redirects = [];
        const unmergedPartitions = [];
        const pendingByName = new Map();
        const candidatesById = new Map();
        const templatesById = new Map();
        const unresolvedThingIds = [];
        const preservedThingIds = [];
        const selectedIds = new Set();
        const proposals = () => [...pendingByName.values()].map(value => {
            const configured = draft.rarityDefinitions.map(definition => definition.key);
            const indices = [...value.variants.keys()].map(rarity => configured.indexOf(rarity));
            const low = Math.min(...indices), high = Math.max(...indices);
            const rarities = configured.slice(low, high + 1);
            const missing = rarities.filter(rarity => !value.variants.has(rarity));
            if (missing.length) fail(`families.${value.name}.rarities`, `The inclusive family range has no proven raw template for ${missing.join(', ')}.`, 'Choose proven keeper templates for every intermediate tier, or lock affected records for rename-only preservation; do not invent missing mechanics.');
            const family = {
                ...(value.existing ? { id: value.existing.id, expectedFingerprint: catalogue.familyFingerprint(value.existing) } : {}),
                name: value.name, minimumRarity: rarities[0], maximumRarity: rarities[rarities.length - 1],
                rarities, variants: rarities.map(rarity => clone(value.variants.get(rarity))),
                ...(value.existing?.valueAnchors ? { valueAnchors: clone(value.existing.valueAnchors) } : {}),
                ...(value.existing?.imageByRarity ? { imageByRarity: clone(value.existing.imageByRarity) } : {})
            };
            const familyOperations = operations.normalize.filter(operation => normalized(operation.familyName) === normalized(value.name));
            return require('./ItemValueService.js').withFamilyAnchors(family,
                familyOperations.map(operation => byId.get(operation.thingId).thing),
                { preferredThingIds: Object.fromEntries(familyOperations.filter(operation => operation.keeperThingId)
                    .map(operation => [operation.rarity, operation.keeperThingId])) });
        });
        const addTemplate = (name, rarity, template, path) => {
            const key = normalized(name);
            let pending = pendingByName.get(key);
            if (!pending) {
                const matching = families.filter(family => normalized(family.name) === key);
                if (matching.length > 1) fail(path, 'The canonical name has multiple saved families.', 'Resolve the existing catalogue identity before migration.');
                const existing = matching[0] || null;
                pending = { name, existing, variants: new Map((existing?.variants || []).map(variant => [variant.rarity, clone(variant)])) };
                pendingByName.set(key, pending);
            }
            const proposed = { ...clone(template), name: pending.name, rarity };
            const known = pending.variants.get(rarity);
            if (known) {
                let existingMechanics, selectedMechanics;
                try {
                    existingMechanics = templateMechanics(known, catalogue);
                    selectedMechanics = templateMechanics(proposed, catalogue);
                } catch (cause) {
                    fail(path, `Native template comparison failed: ${cause.message}`,
                        'Repair the exact saved template field before reviewing this keeper; do not rewrite the existing family.', cause);
                }
                const differences = [...new Set([...Object.keys(existingMechanics), ...Object.keys(selectedMechanics)])]
                    .filter(field => !equal(existingMechanics[field], selectedMechanics[field]));
                if (differences.length) fail(path,
                    `${pending.existing ? 'The selected keeper conflicts with the existing saved family variant' : 'Selected winners at this rarity cannot share one immutable raw family template'}; differing fields: ${differences.join(', ')}.`,
                    pending.existing
                        ? 'Keep the saved family variant unchanged and choose a semantically matching keeper, or lock the distinct item for a new name.'
                        : 'Choose mechanically compatible proven keepers, or lock affected records for distinct-name preservation; do not reverse rounded level scaling.');
            }
            if (!known) pending.variants.set(rarity, proposed);
            return pending;
        };
        for (const group of draft.groups) {
            const keeperMember = group.members.find(member => member.thingId === group.keeperThingId)
                || (!group.requiresKeeperChoice && group.automaticDisposition === 'canonicalize'
                    ? group.members.find(member => !member.locked && member.rawTemplate) : null);
            const keeperSource = keeperMember && byId.get(keeperMember.thingId)?.thing;
            const keeperTemplate = keeperSource && templateFrom(keeperSource, { families, catalogue });
            const observedCohortNeedsContainer = !keeperTemplate && group.members.some(member =>
                !member.locked && (member.thing.containedThingIds?.length || member.thing.containerContents?.length));
            for (const member of group.members) {
                if (selectedIds.has(member.thingId)) fail(`groups.${group.groupId}.members`, 'One Thing appears in multiple review cohorts.', 'Refresh the immutable source review before committing.');
                selectedIds.add(member.thingId);
                const source = byId.get(member.thingId);
                if (!source || !equal(source.thing, member.thing) || !equal(source.holder, member.holder)
                    || member.designFingerprint !== digest(designProjection(source.thing, catalogue))
                    || normalized(source.thing.name) !== normalized(group.originalName) || source.thing.level !== group.level || rarityKey(source.thing.rarity) !== group.rarity) {
                    fail(`groups.${group.groupId}.members.${member.thingId}`, 'The staged member no longer matches its original exact ID, holder, name, level, rarity or state.', 'Create a fresh review; no operations were prepared.');
                }
                if (member.locked) {
                    const naming = draft.renameCandidates.find(candidate => candidate.thingId === member.thingId);
                    const needsDistinctName = group.requiresKeeperChoice
                        ? (group.members.every(value => value.locked)
                            || member.designFingerprint !== keeperMember?.designFingerprint)
                        : Boolean(naming);
                    if (needsDistinctName !== Boolean(naming)) fail(`groups.${group.groupId}.members.${member.thingId}.proposedName`, 'The saved rename candidates do not match the reviewed lock/keeper disposition.', 'Refresh the draft choices and prepare names for exactly the conflicting locked records.');
                    if (naming) {
                        if (typeof referenceIndex?.assertNameMappingSafe !== 'function') fail('referenceIndex.assertNameMappingSafe', 'An authoritative name-reference index is required before renaming.', 'Supply the native complete reference preflight; never guess name-only references.');
                        referenceIndex.assertNameMappingSafe(group.originalName, naming.proposedName, member.thingId);
                        operations.rename.push({ thingId: member.thingId, newName: naming.proposedName });
                        const template = templateFrom(source.thing, { families, catalogue });
                        if (template) addTemplate(naming.proposedName, group.rarity, template, `groups.${group.groupId}.members.${member.thingId}.rawTemplate`);
                        else unresolvedThingIds.push(member.thingId);
                    } else if (!templateFrom(source.thing, { families, catalogue })) unresolvedThingIds.push(member.thingId);
                    continue;
                }
                if (!group.requiresKeeperChoice && group.automaticDisposition === 'preserve') {
                    preservedThingIds.push(member.thingId);
                    continue;
                }
                if (!keeperTemplate) {
                    if (!group.requiresKeeperChoice || !keeperMember) fail(`groups.${group.groupId}.keeperThingId`, 'An unreviewed item has no proven raw family template.', 'Preserve it unchanged or select an exact-cohort keeper for a genuine design conflict.');
                    let candidate;
                    try {
                        candidate = observedKeeperCandidate(source.thing, keeperSource, group.rarity, catalogue,
                            { forceContainer: observedCohortNeedsContainer });
                        assertStateRetention(source.thing, candidate, byId);
                        if (validateCandidate) validateCandidate(candidate, source.thing);
                    } catch (cause) {
                        fail(`things.${member.thingId}.observedKeeperState`, cause.message,
                            'Keep this item unchanged and explicitly resolve incompatible charge, equipment, modules or contents before adopting the selected observed keeper.', cause);
                    }
                    candidatesById.set(member.thingId, candidate);
                    operations.normalize.push({ thingId: member.thingId, keeperThingId: keeperMember.thingId,
                        familyId: null, familyName: null, observedKeeper: true, rarity: group.rarity, level: group.level });
                    unresolvedThingIds.push(member.thingId);
                    continue;
                }
                const pending = addTemplate(group.originalName, group.rarity, keeperTemplate, `groups.${group.groupId}.keeperThingId`);
                templatesById.set(member.thingId, { pending, template: keeperTemplate });
                operations.normalize.push({ thingId: member.thingId, keeperThingId: keeperMember.thingId,
                    familyId: pending.existing?.id || null, familyName: pending.name,
                    automatic: !group.requiresKeeperChoice, rarity: group.rarity, level: group.level });
            }
        }
        if (operations.rename.length !== draft.renameCandidates.length) fail('draft.renameCandidates', 'A rename candidate is outside its reviewed locked cohort.', 'Resume a valid draft containing only the exact locked source records.');
        const familyProposals = proposals();
        const proposalByName = new Map(familyProposals.map(family => [normalized(family.name), family]));
        for (const operation of operations.normalize) {
            if (operation.observedKeeper) continue;
            const source = byId.get(operation.thingId).thing;
            if (typeof scaleBonuses !== 'function') fail('scaleBonuses', 'Canonical migration needs the existing native level/rarity bonus scaler.', 'Supply the native scaler while preparing the commit; do not reconstruct scaled bonuses.');
            const family = proposalByName.get(normalized(operation.familyName));
            let candidate;
            try {
                candidate = CanonicalItemFamilyService.materialize({ family, rarity: operation.rarity,
                    absoluteLevel: operation.level, instance: source, scaleBonuses });
                if (operation.automatic && !equal(automaticBaseProjection(source, catalogue), automaticBaseProjection(candidate, catalogue))) {
                    fail(`things.${operation.thingId}.canonicalBase`, 'Automatic family adoption would change the observed intrinsic design.',
                        'Keep this item unchanged and review the differing saved mechanics; no unapproved automatic replacement is allowed.');
                }
                assertStateRetention(source, candidate, byId);
                if (validateCandidate) validateCandidate(candidate, source);
            } catch (cause) {
                fail(`things.${operation.thingId}.canonicalState`, cause.message,
                    'Keep this item unchanged and explicitly resolve incompatible charge, equipment, modules or contents, or lock it for rename-only preservation.', cause);
            }
            candidatesById.set(operation.thingId, candidate);
        }
        for (const group of draft.groups) {
            const partitions = new Map();
            for (const member of group.members) {
                if (member.locked) continue;
                const source = byId.get(member.thingId);
                const candidate = candidatesById.get(member.thingId);
                if (!candidate) continue;
                if (physicalProtection(source.thing) || physicalProtection(candidate)) continue;
                const key = `${holderKey(source.holder)}|${digest(mergeState(candidate))}`;
                let partition = partitions.get(key);
                if (!partition) { partition = []; partitions.set(key, partition); }
                partition.push(member.thingId);
            }
            for (const ids of partitions.values()) {
                if (ids.length < 2) continue;
                const sortedIds = ids.slice().sort();
                const keepThingId = ids.includes(group.keeperThingId) ? group.keeperThingId : sortedIds[0];
                const sourceThingIds = sortedIds.filter(id => id !== keepThingId);
                // Merging is optional. A structured ID reference inside an
                // ignored record would require rewriting that record, so keep
                // this otherwise mergeable partition separate instead.
                const ignoredReference = sourceThingIds.flatMap(id => referenceIndex?.entriesFor?.(id) || [])
                    .find(entry => entry.path[0] === 'things' && skippedIds.has(entry.path[1]));
                if (ignoredReference) {
                    unmergedPartitions.push({ holder: clone(byId.get(keepThingId).holder), keepThingId,
                        sourceThingIds, field: displayPath(ignoredReference.path),
                        reason: 'A skipped saved item refers to this stack and must remain unchanged.',
                        fix: 'Keep these otherwise compatible stacks separate until the skipped item can be reviewed.' });
                    continue;
                }
                const exactTotalCount = ids.reduce((sum, id) => sum + BigInt(itemCount(byId.get(id).thing)), 0n);
                if (exactTotalCount > BigInt(Number.MAX_SAFE_INTEGER)) {
                    unmergedPartitions.push({ holder: clone(byId.get(keepThingId).holder), keepThingId,
                        sourceThingIds, field: `things.${keepThingId}.count`,
                        reason: 'The optional combined stack count exceeds safe integer precision.',
                        fix: 'Keep these original stack quantities separate; no count is clamped or guessed.' });
                    continue;
                }
                const totalCount = Number(exactTotalCount);
                if (typeof referenceIndex?.prepareRedirects !== 'function'
                    || typeof referenceIndex?.assertSupportedLiveEdit !== 'function') {
                    fail('referenceIndex.prepareRedirects', 'An authoritative structured-reference index with live edit validation is required before retiring source IDs.',
                        'Supply the native complete reference preflight; leave these stacks separate until every dependent reference can be redirected safely.');
                }
                const proposedRedirects = sourceThingIds.map(fromThingId => ({ fromThingId, toThingId: keepThingId }));
                try {
                    const edits = referenceIndex.prepareRedirects([...redirects, ...proposedRedirects]);
                    edits.forEach(edit => referenceIndex.assertSupportedLiveEdit(edit));
                } catch (cause) {
                    if (cause?.code !== 'ITEM_REDIRECT_UNSAFE') throw cause;
                    unmergedPartitions.push({ holder: clone(byId.get(keepThingId).holder), keepThingId,
                        sourceThingIds, field: cause.field, reason: cause.message, fix: cause.fix });
                    continue;
                }
                redirects.push(...proposedRedirects);
                operations.merge.push({ holder: clone(byId.get(keepThingId).holder), keepThingId, sourceThingIds, totalCount });
            }
        }
        for (const conflict of draft.artConflicts) {
            const proposal = proposalByName.get(normalized(conflict.familyName));
            const existing = families.find(family => normalized(family.name) === normalized(conflict.familyName));
            if (!conflict.choices.some(choice => choice.imageId === conflict.selectedImageId)) fail('draft.artConflicts.selectedImageId', 'The staged artwork is not an original listed choice.', 'Select one of the preserved existing image cards.');
            operations.art.push({ familyId: existing?.id || null, familyName: conflict.familyName, rarity: conflict.rarity, imageId: conflict.selectedImageId });
            if (proposal) { proposal.imageByRarity ||= {}; proposal.imageByRarity[conflict.rarity] = conflict.selectedImageId; }
        }
        if (typeof catalogue.validateFamilyCommit === 'function') catalogue.validateFamilyCommit(familyProposals);
        const retired = new Set(redirects.map(redirect => redirect.fromThingId));
        const quantityByHolder = new Map();
        for (const group of draft.groups) for (const member of group.members) {
            const key = holderKey(member.holder);
            const quantity = quantityByHolder.get(key) || { holder: clone(member.holder), type: member.holder.type, previousCount: 0n, newCount: 0n };
            quantity.previousCount += BigInt(itemCount(member.thing));
            quantity.newCount += BigInt(itemCount(member.thing));
            quantityByHolder.set(key, quantity);
        }
        const receiptCount = count => count <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(count) : count.toString();
        const receipt = {
            draftId: draft.id, originalThingIds: [...selectedIds],
            skippedThingIds: (current.skippedMembers || []).map(member => member.thingId),
            survivorThingIds: [...selectedIds].filter(id => !retired.has(id)), retiredThingIds: [...retired],
            renamedThingIds: operations.rename.map(operation => operation.thingId), unresolvedThingIds, preservedThingIds,
            holderQuantities: [...quantityByHolder.values()].map(quantity => ({ ...quantity,
                previousCount: receiptCount(quantity.previousCount), newCount: receiptCount(quantity.newCount) })),
            merges: operations.merge.map(operation => ({ ...clone(operation), previousCounts: [operation.keepThingId, ...operation.sourceThingIds].map(thingId => ({ thingId, count: itemCount(byId.get(thingId).thing) })) })),
            unmergedPartitions
        };
        return freeze({ sourceFingerprint: current.sourceFingerprint, operations, familyProposals,
            candidateStates: [...candidatesById].map(([thingId, candidate]) => ({ thingId, candidate: clone(candidate) })),
            redirects, receipt });
    }

    static applyRenameResponse(draft, batch, xml, { attempt } = {}) {
        const next = clone(draft);
        const ids = batch?.candidateIds;
        if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw new TypeError('Rename response requires exact distinct batch candidate IDs.');
        const candidates = ids.map(id => next.renameCandidates.find(candidate => candidate.thingId === id));
        if (candidates.some(candidate => !candidate || candidate.proposedName || candidate.attempts >= 2)) fail('batch.candidateIds', 'The naming batch is stale or already completed.', 'Repack only unresolved candidates from the current saved draft.');
        if (attempt !== undefined && candidates.some(candidate => candidate.attempts + 1 !== attempt)) fail('attempt', 'This naming attempt does not match the saved candidate counters.', 'Retry each unresolved record only once after its initial completion.');
        const feedback = [];
        let rows = null;
        try {
            const document = Utils.parseXmlDocumentStrict(xml);
            const root = document.documentElement;
            if (root?.tagName !== 'itemRenames' || root.attributes?.length || Array.from(root.childNodes || []).some(child => [3, 4].includes(child.nodeType) && child.textContent.trim())) throw new Error('Return <itemRenames> with nested <item><thingId>…</thingId><name>…</name></item> rows only.');
            rows = children(root);
        } catch (cause) {
            feedback.push(issue('itemRenames', `The XML envelope is malformed: ${cause.message}`, 'Return one well-formed <itemRenames> root and output only the unresolved Thing IDs; accepted sibling names stay reserved.', { cause: cause.message }));
        }
        const byId = new Map();
        if (rows) rows.forEach((row, index) => {
            const path = `itemRenames.${row.tagName}[${index + 1}]`;
            const fields = children(row);
            const idNodes = fields.filter(field => field.tagName === 'thingId');
            const nameNodes = fields.filter(field => field.tagName === 'name');
            const id = idNodes.length === 1 && !children(idNodes[0]).length ? idNodes[0].textContent.trim() : null;
            const reason = row.tagName !== 'item' || row.attributes?.length || Array.from(row.childNodes || []).some(child => [3, 4].includes(child.nodeType) && child.textContent.trim()) || fields.some(field => !['thingId', 'name'].includes(field.tagName))
                || idNodes.length !== 1 || idNodes[0]?.attributes?.length || !id || nameNodes.length !== 1 || nameNodes[0].attributes?.length || children(nameNodes[0]).length || !nameNodes[0].textContent.trim()
                ? issue(path, 'Each row needs one known thingId and one nonblank plain-text name without attributes or nested fields.', 'Return exactly <item><thingId>existing ID</thingId><name>Distinct Name</name></item>.') : null;
            if (!id || !ids.includes(id)) { feedback.push(reason || issue(`${path}.thingId`, `Unknown or unrequested ID ${id}.`, 'Output only unresolved IDs from this batch; context-only accepted siblings must be omitted.')); return; }
            const values = byId.get(id) || []; values.push({ name: nameNodes[0]?.textContent.trim(), reason, path }); byId.set(id, values);
        });
        const reserved = reservations(next);
        for (const candidate of candidates) {
            candidate.attempts += 1;
            const entries = byId.get(candidate.thingId) || [];
            let problem = !rows ? feedback[0] : entries.length !== 1
                ? issue(`itemRenames.${candidate.thingId}`, entries.length ? 'This Thing ID appears more than once.' : 'This unresolved Thing ID is missing.', 'Return exactly one row for this ID, preserving already accepted sibling names.') : entries[0].reason;
            const name = entries[0]?.name;
            if (!problem && reserved.has(normalized(name))) problem = issue(`${entries[0].path}.name`, `The name ${JSON.stringify(name)} is already reserved.`, 'Choose a distinct canonical name absent from active, protected and already accepted names; keep the original mechanics.');
            if (!problem) {
                candidate.proposedName = name; candidate.unresolvedReason = null;
                reserved.set(normalized(name), candidate.thingId);
            } else {
                candidate.unresolvedReason = `${problem.field}: ${problem.message} ${problem.fix}`;
                if (!feedback.includes(problem)) feedback.push(problem);
                if (candidate.attempts === 2) {
                    const label = next.rarityDefinitions.find(definition => definition.key === rarityKey(candidate.thing.rarity))?.label || Utils.capitalizeProperNoun(String(candidate.thing.rarity).replace(/[_-]/g, ' '));
                    const base = `${candidate.originalName}, L${candidate.thing.level}, ${label}`;
                    let fallback = base, suffix = 2;
                    while (reserved.has(normalized(fallback))) fallback = `${base} v${suffix++}`;
                    candidate.proposedName = fallback; candidate.unresolvedReason = null; candidate.usedDeterministicFallback = true;
                    reserved.set(normalized(fallback), candidate.thingId);
                }
            }
        }
        next.nameFeedback.push({ batchId: batch.batchId, attempt: attempt ?? null, feedback: clone(feedback),
            accepted: candidates.filter(candidate => candidate.proposedName).map(candidate => ({ thingId: candidate.thingId, name: candidate.proposedName })) });
        next.nameBatchStatus = next.renameCandidates.every(candidate => candidate.proposedName) ? 'complete' : 'needs-correction';
        return refreshReady(next);
    }
}

module.exports = ItemFamilyMigrationService;
