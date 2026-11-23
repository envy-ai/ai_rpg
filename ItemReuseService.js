const ItemCatalogue = require('./ItemCatalogue.js');
const Thing = require('./Thing.js');
const ItemChargePool = require('./ItemChargePool.js');
const IdGenerator = require('./IdGenerator.js');
const ThingFieldRegistry = require('./ThingFieldRegistry.js');
const ItemFamilySearchIndex = require('./ItemFamilySearchIndex.js');

const clone = value => JSON.parse(JSON.stringify(value));
const key = value => String(value || '').trim().normalize('NFC').toLowerCase();
const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(field => [field, ordered(value[field])])) : value;
const same = (a, b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
const supplied = value => value !== undefined && value !== null
    && !(typeof value === 'string' && !value.trim());

class ItemSeedConstraintConflict extends Error {
    constructor(field, requested, expected, familyName, rarity) {
        const show = value => value === undefined ? 'omitted' : JSON.stringify(value);
        const detail = `item.${field} conflicts with canonical family ${show(familyName)} (${rarity}). Requested value is ${show(requested)}. Canonical value is ${show(expected)}.`;
        super(`${detail} Use the requested value when authoring this variant, or use the fixed canonical value when requesting reuse.`);
        this.name = 'ItemSeedConstraintConflict';
        this.detail = detail;
    }
}

/** Per-operation preparation, shared authoring, and explicit post-commit persistence. */
class ItemReuseService {
    constructor({ catalogue = ItemCatalogue, authorFamily, matchFamilies = null, searchIndex = null, prepareVariant = null, rarityDefinitions = null } = {}) {
        if (typeof authorFamily !== 'function') throw new Error('Item reuse requires an authorFamily callback.');
        this.catalogue = catalogue;
        this.authorFamily = authorFamily;
        if (matchFamilies !== null && typeof matchFamilies !== 'function') throw new TypeError('Item family matching requires a callback.');
        this.matchFamilies = matchFamilies;
        this.searchIndex = searchIndex || new ItemFamilySearchIndex({ catalogue });
        this.prepareVariant = prepareVariant;
        this.rarityDefinitions = rarityDefinitions;
        this.inflight = new Map();
    }

    static stripBindings(value) {
        if (Array.isArray(value)) return value.map(ItemReuseService.stripBindings);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
            .filter(([field]) => !['id', 'sourceItemId', 'sourceStatusId', 'sourceId', 'appliedAt', 'createdAt', 'lastUpdated'].includes(field))
            .map(([field, child]) => [field, ItemReuseService.stripBindings(child)]));
        return value;
    }

    static materializeBindings(value) {
        const item = clone(value);
        if (item.chargePool && item.chargePool.amount === undefined) item.chargePool = ItemChargePool.materialize(item.chargePool);
        const freshGrant = grant => ({ ...grant,
            id: IdGenerator.next('techniqueGrant', require('./TechniqueService.js').getDefinition(grant.techniqueId)?.name || item.name) });
        if (item.techniqueGrants?.length) item.techniqueGrants = item.techniqueGrants.map(grant => ({ ...freshGrant(grant), sourceItemId: null }));
        const status = effect => {
            if (!effect || typeof effect !== 'object') return effect;
            const copy = clone(effect);
            if (copy.techniqueGrants?.length) copy.techniqueGrants = copy.techniqueGrants.map(freshGrant);
            return copy;
        };
        for (const field of ['causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper', 'causeStatusEffect']) {
            if (item[field]) item[field] = Array.isArray(item[field]) ? item[field].map(status) : status(item[field]);
        }
        for (const field of ['causeStatusEffects', 'statusEffects']) if (item[field]) item[field] = item[field].map(status);
        return item;
    }

    getRarities() {
        return typeof this.rarityDefinitions === 'function'
            ? this.rarityDefinitions() : (this.rarityDefinitions || Thing.getAllRarityDefinitions());
    }

    normalizeRarity(value) {
        const found = this.getRarities().find(entry => [entry.key, entry.label].some(name => key(name) === key(value)));
        if (!found) throw new Error(`item.rarity "${value}" is unknown; choose ${this.getRarities().map(entry => entry.key).join(', ')}.`);
        return found.key;
    }

    validateFamily(value, requestedName, { existingFamily = null, requestedRarity = null, renamedDesign = false, absoluteLevel = null } = {}) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('itemFamily requires a complete portable-item family; author the design rather than returning a nonstandard classification.');
        if (Object.hasOwn(value, 'reusable')) throw new Error('itemFamily.reusable is no longer an authored field; remove it and return the complete canonical family.');
        if (value.name !== undefined && key(value.name) !== key(requestedName)) throw new Error(`itemFamily.name must be "${requestedName}" when echoed; omit the known name or preserve it exactly.`);
        const targetRarity = requestedRarity == null ? null : this.normalizeRarity(requestedRarity);
        const minimumRarity = existingFamily
            ? (this.getRarities().findIndex(entry => entry.key === targetRarity) < this.getRarities().findIndex(entry => entry.key === existingFamily.minimumRarity)
                ? targetRarity : existingFamily.minimumRarity)
            : renamedDesign ? targetRarity : this.normalizeRarity(value.minimumRarity);
        const maximumRarity = existingFamily
            ? (this.getRarities().findIndex(entry => entry.key === targetRarity) > this.getRarities().findIndex(entry => entry.key === existingFamily.maximumRarity)
                ? targetRarity : existingFamily.maximumRarity)
            : renamedDesign ? targetRarity : this.normalizeRarity(value.maximumRarity);
        if (!minimumRarity || !maximumRarity) throw new Error('itemFamily requested rarity is required for a renamed single-tier design.');
        if (value.minimumRarity !== undefined && this.normalizeRarity(value.minimumRarity) !== minimumRarity) throw new Error(`itemFamily.minimumRarity must be ${minimumRarity} when echoed; the server owns this known extension boundary.`);
        if (value.maximumRarity !== undefined && this.normalizeRarity(value.maximumRarity) !== maximumRarity) throw new Error(`itemFamily.maximumRarity must be ${maximumRarity} when echoed; the server owns this known extension boundary.`);
        const definitions = this.getRarities();
        const low = definitions.findIndex(entry => entry.key === minimumRarity);
        const high = definitions.findIndex(entry => entry.key === maximumRarity);
        if (low > high) throw new Error('itemFamily.minimumRarity must precede maximumRarity in the configured rarity order.');
        const rarities = definitions.slice(low, high + 1).map(entry => entry.key);
        if (targetRarity && !rarities.includes(targetRarity)) throw new Error(`itemFamily rarity range must include requested rarity ${targetRarity}.`);
        const missingRarities = existingFamily ? rarities.filter(rarity => !existingFamily.rarities.includes(rarity)) : rarities;
        if (!Array.isArray(value.variants) || value.variants.length !== missingRarities.length) {
            throw new Error(`itemFamily.variants requires exactly one item for each unknown rarity: ${missingRarities.join(', ')}.`);
        }
        const variants = value.variants.map((raw, index) => {
            const item = clone(raw);
            if (item.name === undefined || item.name === null || String(item.name).trim() === '') item.name = requestedName.trim();
            if (item.rarity === undefined || item.rarity === null || String(item.rarity).trim() === '') item.rarity = missingRarities[index];
            for (const field of ['techniqueGrants', 'statusEffects', 'causeStatusEffects', 'causeStatusEffectOnTarget', 'causeStatusEffectOnEquipper', 'causeStatusEffect']) {
                if (item[field]) item[field] = ItemReuseService.stripBindings(item[field]);
            }
            if (key(item.name) !== key(requestedName)) throw new Error(`itemFamily.variants[${index}].name must be "${requestedName}".`);
            item.name = requestedName.trim();
            if ((item.itemOrScenery || item.thingType) !== 'item') throw new Error(`itemFamily.variants[${index}] must be a portable item; scenery cannot be a standard item family.`);
            item.rarity = this.normalizeRarity(item.rarity);
            if (item.rarity !== missingRarities[index]) throw new Error(`itemFamily.variants[${index}].rarity must be ${missingRarities[index]} at this position; omit the known tier or echo it exactly.`);
            if (item.hiddenFromPlayer === true || item.containedThingIds?.length || item.containerContents?.length
                || item.installedModuleIds?.length || item.moduleInstalledOnItemId) {
                throw new Error(`itemFamily.variants[${index}] contains instance state; omit hidden state, contents and installed-module bindings.`);
            }
            if (supplied(item.count) && item.count !== 1) throw new Error(`itemFamily.variants[${index}].count is fixed to one template unit; omit it or use 1.`);
            if (supplied(item.relativeLevel) && item.relativeLevel !== 0) throw new Error(`itemFamily.variants[${index}].relativeLevel is instance placement state; omit it or use 0.`);
            if (supplied(item.level) && item.level !== 1) throw new Error(`itemFamily.variants[${index}].level is not an authored absolute level; omit it and let the server materialize the requested level.`);
            for (const field of ['value', 'weight']) {
                if (item[field] === undefined || item[field] === null || (typeof item[field] === 'string' && !item[field].trim())) delete item[field];
                else if ((typeof item[field] !== 'number' && typeof item[field] !== 'string') || !Number.isFinite(Number(item[field]))) {
                    throw new Error(`itemFamily.variants[${index}].${field} must be a finite number or omitted.`);
                } else item[field] = Number(item[field]);
                if (field === 'value' && item[field] !== undefined && (item[field] < 0 || item[field] > Number.MAX_SAFE_INTEGER)) {
                    throw new Error(`itemFamily.variants[${index}].value must be a non-negative per-unit price within the safe currency range; provide the price at the supplied absolute item level.`);
                }
            }
            if (item.statusEffects !== undefined && (!Array.isArray(item.statusEffects) || item.statusEffects.some(effect => !effect || effect.duration !== -1))) {
                throw new Error(`itemFamily.variants[${index}].statusEffects must contain only permanent intrinsic effects (duration -1); omit temporary item buffs.`);
            }
            if (item.chargePool) {
                const pool = ItemChargePool.normalizePool(item.chargePool, { template: item.chargePool.amount === undefined });
                if (pool.initialAmount === undefined) throw new Error(`itemFamily.variants[${index}].chargePool.initialAmount is required; declare charge for fresh copies explicitly.`);
                item.chargePool = ItemChargePool.templateFrom(pool);
            }
            item.count = 1;
            item.relativeLevel = 0;
            delete item.level;
            item.itemOrScenery = 'item';
            if (!Array.isArray(item.attributeBonuses)) item.attributeBonuses = [];
            item.unscaledAttributeBonuses = clone(item.attributeBonuses);
            const fieldRegistry = new ThingFieldRegistry();
            const slotClearingFields = fieldRegistry.getFields({ builtIn: false })
                .filter(field => field.clearThingSlotWhenPresent === true
                    && ThingFieldRegistry.hasMeaningfulValue(item[field.fieldName]));
            if (slotClearingFields.length) {
                const patch = Object.fromEntries(slotClearingFields.map(field => [field.fieldName, item[field.fieldName]]));
                item.slot = fieldRegistry.applyPatchToData(item, patch, { filter: { builtIn: false } }).data.slot;
            }
            if (this.prepareVariant) this.prepareVariant(ItemReuseService.materializeBindings(item));
            return item;
        });
        if (new Set(variants.map(item => item.rarity)).size !== missingRarities.length) {
            throw new Error('itemFamily.variants repeats a rarity; return every unknown rarity exactly once.');
        }
        const allVariants = existingFamily ? [...existingFamily.variants, ...variants] : variants;
        const valueAnchors = clone(existingFamily?.valueAnchors || {});
        if (absoluteLevel !== null) {
            if (!Number.isSafeInteger(absoluteLevel) || absoluteLevel < 1) throw new Error('item.absoluteLevel must be a positive frozen safe integer before family value authoring.');
            for (const variant of variants) {
                const anchor = require('./ItemValueService.js').observedAnchor({ level: absoluteLevel, metadata: { value: variant.value } });
                if (anchor) valueAnchors[variant.rarity] = anchor;
            }
        }
        return { ...(existingFamily ? { id: existingFamily.id,
                expectedFingerprint: existingFamily.expectedFingerprint
                    || this.catalogue.familyFingerprint(existingFamily),
                imageByRarity: clone(existingFamily.imageByRarity || {}) } : {}),
            name: requestedName.trim(), minimumRarity, maximumRarity, rarities,
            variants: rarities.map(rarity => allVariants.find(item => item.rarity === rarity)),
            ...(Object.keys(valueAnchors).length ? { valueAnchors } : {}) };
    }

    /** Narrative text guides design selection. Item type labels compare by normalized spelling. */
    assertSeedConstraints(seed, variant, family, rarity, absoluteLevel) {
        const ignored = new Set(['name', 'rarity', 'count', 'relativeLevel', 'level', 'hiddenFromPlayer',
            'discoveryDifficulty', 'itemOrScenery', 'thingType', 'reason', 'notes', 'description',
            'shortDescription', 'designIntent', 'familyId', 'identityBound', 'containerContents',
            'containedThingIds', 'installedModuleIds', 'moduleInstalledOnItemId']);
        for (const [field, value] of Object.entries(seed || {})) {
            if (ignored.has(field) || !supplied(value)) continue;
            let expected = variant[field];
            let matches;
            if (['value', 'weight'].includes(field) && Number.isFinite(Number(value)) && Number.isFinite(Number(expected))) {
                expected = field === 'value' && family.valueAnchors?.[rarity] && absoluteLevel !== null
                    ? require('./utils/item-value-formula.js').evaluateItemValue({ ...family.valueAnchors[rarity], level: absoluteLevel }) : Number(expected);
                matches = Number(value) === expected;
            } else if (field === 'type' && typeof value === 'string' && typeof expected === 'string') {
                matches = key(value) === key(expected);
            } else {
                matches = same(value, expected);
            }
            if (!matches) throw new ItemSeedConstraintConflict(field, value, expected, family.name, rarity);
        }
    }

    createSession() {
        const service = this;
        const epoch = this.catalogue.generation;
        if (this.epoch !== epoch) { this.inflight.clear(); this.epoch = epoch; }
        const staged = new Map(), reviews = [];
        let committed = false, stagingRevision = 0;
        const assertWorld = () => {
            if (service.catalogue.generation !== epoch) throw new Error('Item generation was cancelled because the game changed; start a new request in the current game.');
            if (committed) throw new Error('Item reuse session is already committed.');
        };
        const lookup = name => {
            const stagedFamily = staged.get(key(name));
            if (stagedFamily) return stagedFamily;
            const matches = service.catalogue.getFamiliesByName(name);
            if (matches.length > 1) throw new Error(`Item name "${name}" matches multiple canonical families; resolve their identity before generating an item.`);
            return matches[0] || null;
        };
        const spec = (request, overlay = [...staged.values()]) => {
            const seed = request.seed || {};
            const proposal = Object.fromEntries(['name', 'description', 'shortDescription', 'designIntent', 'notes',
                'rarity', 'count', 'relativeLevel', 'absoluteLevel'].map(field => [field, supplied(request[field]) ? request[field] : seed[field]])
                .filter(([, value]) => supplied(value)));
            if (proposal.absoluteLevel === undefined && request.level !== undefined) proposal.absoluteLevel = request.level;
            if (supplied(proposal.rarity)) proposal.rarity = service.normalizeRarity(proposal.rarity);
            proposal.constraints = Object.fromEntries(Object.entries(seed).filter(([field]) => ![
                'name', 'description', 'shortDescription', 'designIntent', 'notes', 'reason', 'familyId', 'identityBound'
            ].includes(field) && !(field === 'value' && request.canonicalValueForReuse)));
            const hits = service.searchIndex.search(proposal, { limit: 8, stagedFamilies: overlay });
            if (!Array.isArray(hits) || hits.length > 8) throw new Error('Item family search must return at most eight candidates.');
            const candidates = hits.map(({ family }, index) => ({ reference: `candidate_${index + 1}`, family }));
            return { proposal, candidates, collision: Boolean(lookup(request.name)), overlay: clone(overlay),
                revision: service.catalogue.familyRevision, stagingRevision };
        };
        const evidenceSignature = value => JSON.stringify(value.candidates.map(({ reference, family }) =>
            [reference, key(family.name), service.catalogue.familyFingerprint(family)]));
        const validateDecision = (decision, selection, row) => {
            if (!decision || typeof decision !== 'object') throw new Error('itemFamilyMatches.match requires a reuse or create-new decision for every proposal.');
            if (decision.familyReference != null) {
                const candidate = selection.candidates.find(entry => entry.reference === decision.familyReference);
                if (!candidate) throw new Error('itemFamilyMatches.match.familyReference must reference a supplied candidate for this row; select a listed reference or createNew.');
                const rarity = selection.proposal.rarity ? service.normalizeRarity(selection.proposal.rarity) : null;
                const variant = candidate.family.variants.find(entry => entry.rarity === rarity);
                if (variant) {
                    try {
                        service.assertSeedConstraints(selection.proposal.constraints, variant, candidate.family, rarity,
                            selection.proposal.absoluteLevel ?? null);
                    } catch (cause) {
                        if (!(cause instanceof ItemSeedConstraintConflict)) throw cause;
                        const path = row === undefined ? 'itemFamilyMatches.match' : `itemFamilyMatches.match[row=${row}]`;
                        const newNameInstruction = selection.collision
                            ? 'Supply a distinct newName with createNew=true because the proposed name is already in use.'
                            : 'Omit newName for this row.';
                        throw new Error(`${path}.familyReference ${candidate.reference} is incompatible with ${JSON.stringify(selection.proposal.name)}. ${cause.detail} Choose a compatible supplied familyReference for this row or return createNew=true. ${newNameInstruction}`, { cause });
                    }
                }
                return;
            }
            const newName = decision.newName?.trim() || selection.proposal.name;
            if (!newName || lookup(newName)) throw new Error('itemFamilyMatches.match.newName must be a distinct new canonical name when creating a design whose proposed name already exists; choose a new name or reuse a supplied candidate.');
        };
        const choose = async requests => {
            const selections = requests.map(request => spec(request));
            const pending = selections.map((selection, index) => ({ selection, index }))
                .filter(({ selection }) => selection.candidates.length || selection.collision);
            const decisions = selections.map(() => ({ familyReference: null }));
            if (pending.length) {
                if (!service.matchFamilies) throw new Error('Item family candidates require a semantic matchFamilies adapter; do not silently author a new family after matching fails.');
                const run = () => service.matchFamilies({ requests: pending.map(({ selection }) => selection),
                    context: requests[0].context || {},
                    validateDecision: (decision, index, row = index + 1) => validateDecision(decision, pending[index].selection, row) });
                const answer = requests[0].withNestedPrompt ? await requests[0].withNestedPrompt(run) : await run();
                assertWorld();
                if (!Array.isArray(answer) || answer.length !== pending.length) throw new Error('Item family matching must return exactly one decision per proposal.');
                pending.forEach(({ selection, index }, position) => {
                    validateDecision(answer[position], selection, position + 1);
                    decisions[index] = answer[position];
                });
            }
            return selections.map((selection, index) => ({ spec: selection, decision: decisions[index] }));
        };
        const assertCurrent = () => {
            assertWorld();
            for (const review of reviews) if (review.revision !== service.catalogue.familyRevision) {
                if (evidenceSignature(spec(review.request, review.overlay)) !== review.signature) {
                    throw new Error(`Item family candidates for "${review.request.name}" changed after review; restart before placing generated items.`);
                }
                review.revision = service.catalogue.familyRevision;
            }
            service.catalogue.validateFamilyCommit([...staged.values()]);
        };
        const resolve = async (request = {}, preparedChoice = null, reconciliations = 0) => {
                assertWorld();
                const proposedName = typeof request.name === 'string' ? request.name.trim() : '';
                if (!proposedName || request.itemOrScenery === 'scenery' || request.seed?.itemOrScenery === 'scenery') return null;
                const seed = { ...(request.seed || {}) };
                const absoluteLevel = request.absoluteLevel ?? request.level ?? null;
                if (absoluteLevel !== null && (!Number.isSafeInteger(absoluteLevel) || absoluteLevel < 1)) throw new Error('item.absoluteLevel must be a positive frozen safe integer before family resolution.');
                request = { ...request, name: proposedName, ...(absoluteLevel !== null ? { absoluteLevel } : {}) };
                for (const field of ['description', 'shortDescription', 'designIntent', 'notes']) {
                    const value = supplied(request[field]) ? request[field] : seed[field];
                    if (supplied(value) && typeof value !== 'string') throw new TypeError(`item.${field} must be text when supplied; omit blank guidance.`);
                    if (supplied(value)) request[field] = value;
                    else delete request[field];
                }
                if (request.withNestedPrompt != null && typeof request.withNestedPrompt !== 'function') throw new TypeError('Item reuse withNestedPrompt must be a callback runner.');
                const familyId = supplied(request.familyId) ? request.familyId : supplied(seed.familyId) ? seed.familyId : null;
                for (const value of [request.identityBound, seed.identityBound]) if (supplied(value) && typeof value !== 'boolean') {
                    throw new TypeError('item.identityBound must be true or false when supplied.');
                }
                if (familyId !== null && typeof familyId !== 'string') throw new TypeError('item.familyId must be an exact canonical family ID when supplied.');
                const bound = familyId != null || request.identityBound === true || seed.identityBound === true;
                let choice = null, family = null, name = proposedName;
                if (bound) {
                    family = familyId ? service.catalogue.getFamilyById(familyId) : lookup(proposedName);
                    if (!family || key(family.name) !== key(proposedName)) throw new Error(`item.familyId/name does not reference the saved canonical family "${proposedName}"; preserve the exact bound identity.`);
                } else {
                    choice = preparedChoice || (await choose([request]))[0];
                    if (evidenceSignature(spec(request)) !== evidenceSignature(choice.spec)) {
                        if (reconciliations >= 3) throw new Error('Item matching changed repeatedly during review; restart generation in the current catalogue.');
                        return resolve(request, null, reconciliations + 1);
                    }
                    validateDecision(choice.decision, choice.spec);
                    family = choice.decision.familyReference == null ? null
                        : choice.spec.candidates.find(entry => entry.reference === choice.decision.familyReference).family;
                    name = family?.name || choice.decision.newName?.trim() || proposedName;
                }
                // Merchant roster prices guide newly authored stock, while an
                // accepted existing design keeps its canonical scaled value.
                if (family && request.canonicalValueForReuse) delete seed.value;
                const requestedRarity = request.rarity ?? seed.rarity;
                const normalizedRequestedRarity = requestedRarity === undefined || requestedRarity === null || String(requestedRarity).trim() === ''
                    ? null : service.normalizeRarity(requestedRarity);
                if (family && !normalizedRequestedRarity) {
                    // An open roster may draw a configured tier from an existing family.
                    const choices = service.getRarities().filter(entry => family.rarities.includes(entry.key));
                    const total = choices.reduce((sum, entry) => sum + (Number(entry.prevalence) || 0), 0);
                    if (total <= 0) throw new Error(`Item family "${name}" has no positive configured rarity prevalence.`);
                    let roll = Math.random() * total;
                    for (const entry of choices) { roll -= Number(entry.prevalence) || 0; if (roll < 0) { request = { ...request, rarity: entry.key }; break; } }
                    if (!request.rarity) request = { ...request, rarity: choices[choices.length - 1].key };
                }
                const targetRarity = request.rarity ?? normalizedRequestedRarity;
                if (!family || (targetRarity && !family.rarities.includes(service.normalizeRarity(targetRarity)))) {
                    const canonicalSeed = Object.fromEntries(Object.entries(seed).filter(([field]) => ![
                        'count', 'relativeLevel', 'level', 'hiddenFromPlayer', 'discoveryDifficulty', 'rarity', 'reason',
                        'notes', 'containerContents', 'containedThingIds', 'installedModuleIds', 'moduleInstalledOnItemId'
                        , 'familyId', 'identityBound', 'designIntent'
                    ].includes(field)));
                    if (canonicalSeed.name !== undefined) canonicalSeed.name = name;
                    const sourceFamily = family?.id ? service.catalogue.getFamilyById(family.id) : null;
                    const authorKey = `${epoch}:${key(name)}:${targetRarity || ''}:${absoluteLevel}:${sourceFamily?.id || ''}:${sourceFamily ? service.catalogue.familyFingerprint(sourceFamily) : ''}:${JSON.stringify(ordered({ ...canonicalSeed, designIntent: request.designIntent, description: request.description, shortDescription: request.shortDescription, notes: request.notes, contextGuidance: Object.fromEntries(['itemContext', 'additionalLore', 'abilityContext'].map(field => [field, request.context?.[field]])) }))}`;
                    const awaitAuthoring = () => {
                        if (!service.inflight.has(authorKey)) {
                            const pending = Promise.resolve().then(() => service.authorFamily({ ...request, name, seed: canonicalSeed,
                                existingFamily: family || null, requestedRarity: targetRarity || null }))
                                .then(value => service.validateFamily(value, name, { existingFamily: family || null,
                                    requestedRarity: targetRarity || null, renamedDesign: Boolean(request.renamedDesign), absoluteLevel }));
                            service.inflight.set(authorKey, pending);
                            pending.catch(() => { if (service.inflight.get(authorKey) === pending) service.inflight.delete(authorKey); });
                        }
                        return service.inflight.get(authorKey);
                    };
                    family = request.withNestedPrompt
                        ? await request.withNestedPrompt(awaitAuthoring)
                        : await awaitAuthoring();
                    assertWorld();
                    if (choice && evidenceSignature(spec(request)) !== evidenceSignature(choice.spec)) {
                        if (reconciliations >= 3) throw new Error('Item matching changed repeatedly during authoring; restart generation in the current catalogue.');
                        return resolve(request, null, reconciliations + 1);
                    }
                    staged.set(key(name), family);
                    stagingRevision += 1;
                }
                let rarity = targetRarity ? service.normalizeRarity(targetRarity) : null;
                if (!rarity) {
                    // Use configured prevalence only within the family's allowed range.
                    const choices = service.getRarities().filter(entry => family.rarities.includes(entry.key));
                    const total = choices.reduce((sum, entry) => sum + (Number(entry.prevalence) || 0), 0);
                    if (total <= 0) throw new Error(`Item family "${name}" has no positive configured rarity prevalence.`);
                    let roll = Math.random() * total;
                    rarity = choices[choices.length - 1].key;
                    for (const entry of choices) { roll -= Number(entry.prevalence) || 0; if (roll < 0) { rarity = entry.key; break; } }
                }
                const variant = family.variants.find(item => item.rarity === rarity);
                if (!variant) throw new Error(`Item family "${name}" lacks its saved ${rarity} variant; repair the catalogue before generating copies.`);
                if (!family.valueAnchors?.[rarity] && absoluteLevel !== null) {
                    const anchor = require('./ItemValueService.js').observedAnchor({ level: absoluteLevel, metadata: { value: variant.value } });
                    if (anchor) {
                        family = { ...family, ...(family.id ? { expectedFingerprint: family.expectedFingerprint || service.catalogue.familyFingerprint(family) } : {}),
                            valueAnchors: { ...(family.valueAnchors || {}), [rarity]: anchor } };
                        staged.set(key(name), family);
                        stagingRevision += 1;
                    }
                }
                service.assertSeedConstraints(seed, variant, family, rarity, absoluteLevel);
                const item = clone(variant);
                item.name = family.name;
                item.itemReuseProposalName = proposedName;
                item.itemReuseResolution = { proposedName, canonicalName: family.name, familyId: family.id || null }; 
                item.itemReuseFamilyName = family.name;
                item.itemFamilyId = family.id || null;
                item.count = request.count ?? seed.count ?? 1;
                item.relativeLevel = request.relativeLevel ?? seed.relativeLevel ?? item.relativeLevel ?? 0;
                if (request.absoluteLevel !== undefined) {
                    if (!Number.isInteger(request.absoluteLevel) || request.absoluteLevel < 1) {
                        throw new Error('item.absoluteLevel must be a positive frozen integer; resolve the owner/location level before family materialization.');
                    }
                    item.absoluteLevel = request.absoluteLevel;
                    item.level = request.absoluteLevel;
                }
                item.hiddenFromPlayer = seed.hiddenFromPlayer ?? false;
                item.discoveryDifficulty = seed.discoveryDifficulty ?? null;
                if (seed.containerContents !== undefined) item.containerContents = clone(seed.containerContents);
                item.attributeBonuses = clone(variant.unscaledAttributeBonuses);
                if (family.valueAnchors?.[rarity] && absoluteLevel !== null) {
                    item.itemValueAnchor = clone(family.valueAnchors[rarity]);
                    require('./ItemValueService.js').applyAnchor(item, item.itemValueAnchor);
                    // The parser-facing item record carries its final per-unit value.
                    item.value = item.metadata.value;
                }
                if (choice) reviews.push({ request, signature: evidenceSignature(choice.spec),
                    overlay: choice.spec.overlay, revision: service.catalogue.familyRevision });
                return ItemReuseService.materializeBindings(item);
        };
        return {
            assertCurrent,
            resolve,
            async resolveBatch(requests) {
                if (!Array.isArray(requests)) throw new TypeError('Item family batch requires an array of requests.');
                const resolved = [];
                for (let start = 0; start < requests.length; start += 8) {
                    const chunk = requests.slice(start, start + 8);
                    const free = chunk.filter(request => request.itemOrScenery !== 'scenery' && request.seed?.itemOrScenery !== 'scenery'
                        && !request.familyId && !request.seed?.familyId && !request.identityBound && !request.seed?.identityBound);
                    const choices = await choose(free);
                    let cursor = 0;
                    for (const request of chunk) resolved.push(await resolve(request, free.includes(request) ? choices[cursor++] : null));
                }
                return resolved;
            },
            commit() {
                assertCurrent();
                const families = service.catalogue.commitFamilies([...staged.values()]);
                committed = true;
                return families;
            }
        };
    }
}
module.exports = ItemReuseService;
