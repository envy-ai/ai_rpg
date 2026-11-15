'use strict';

const clone = value => JSON.parse(JSON.stringify(value));
const normalized = value => String(value || '').trim().normalize('NFC').toLowerCase();
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const pathKey = path => JSON.stringify(path);
const sameHolder = (a, b) => a?.type === b?.type && a?.id === b?.id;
const displayPath = path => path.reduce((text, segment) => typeof segment === 'number' ? `${text}[${segment}]` : `${text ? text + '.' : ''}${segment}`, '');
const freeze = value => {
    if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
};
const fail = (path, message, fix, code = null) => {
    const field = Array.isArray(path) ? displayPath(path) : path;
    const error = new Error(`${field}: ${message} ${fix}`);
    error.field = field; error.fix = fix;
    if (code) error.code = code;
    throw error;
};
const unsafeRedirect = (path, message, fix) => fail(path, message, fix, 'ITEM_REDIRECT_UNSAFE');
const ID_FIELDS = new Set(['thingid', 'itemid', 'sourcethingid', 'sourceitemid', 'targetthingid', 'targetitemid',
    'ammoitemid', 'ammunitionitemid', 'baseitemid', 'moduleitemid', 'containerid', 'weaponitemid',
    'selecteditemid', 'selectedthingid', 'moduleinstalledonitemid', 'itemsourceid']);
const ID_LIST_FIELDS = new Set(['thingids', 'itemids', 'sourcethingids', 'sourceitemids', 'targetthingids',
    'targetitemids', 'consumedthingids', 'consumeditemids', 'selectedthingids', 'selecteditemids', 'installedmoduleids']);
const NAME_FIELDS = new Set(['itemname', 'thingname', 'weaponname', 'weapon', 'ammoitemname', 'ammunitionitemname',
    'sourceitemname', 'sourcethingname', 'targetitemname', 'targetthingname', 'selecteditemname', 'selectedthingname', 'item', 'thing']);
const NARRATIVE_FIELDS = new Set(['description', 'shortdescription', 'prose', 'summary', 'text', 'content', 'message',
    'event', 'events', 'prompt', 'imageprompt', 'guidance', 'playerguidance', 'reason', 'intent', 'instructions', 'instruction',
    'note', 'notes', 'ainotes', 'personalitynotes', 'label', 'title', 'goal', 'goals', 'secrets', 'memories', 'aliases',
    'filename', 'filepath', 'url', 'imageurl', 'worldlineageid', 'runtimemechanicsfingerprint', 'plan', 'steps',
    'role', 'directive', 'directives', 'importantmemories', 'personalitytraits', 'characterarc', 'error']);
const EXCLUDED_ROOTS = new Set(['itemCatalogue', 'itemFamilyMigrationDraft', 'migrationDraft']);
const fieldKey = value => String(value || '').replace(/_/g, '').toLowerCase();
const itemTyped = parent => ['thing', 'item', 'equipment', 'weapon'].includes(normalized(parent?.entityType || parent?.sourceKind || parent?.sourceType || parent?.kind || parent?.type));
const itemNameTyped = parent => ['thing', 'item', 'equipment', 'weapon'].includes(normalized(parent?.entityType || parent?.kind || parent?.type));
const canonicalThingPath = path => path.length === 3 && path[0] === 'things' && path[2] === 'id';
const canonicalThingName = path => path.length === 3 && path[0] === 'things' && path[2] === 'name';
const embeddedThing = (parent, path) => parent?.thingType === 'item' || parent?.itemOrScenery === 'item'
    || ['item', 'thing', 'weapon'].includes(fieldKey(path[path.length - 2]));
const valueAt = (root, path) => path.reduce((value, segment) => value?.[segment], root);
const salvageHistoryIdsPath = path => path.length === 4 && path[0] === 'chatHistory'
    && Number.isInteger(path[1]) && path[2] === 'metadata' && path[3] === 'salvageRecoveredItemIds';
const salvageHistoryIdEntry = entry => Number.isInteger(entry.path.at(-1))
    && salvageHistoryIdsPath(entry.path.slice(0, -1));
const nativeLedgerPath = path => path.length === 3 && path[0] === 'players'
    && ['inventory', 'barterInventory'].includes(path[2])
    || path.length === 4 && path[0] === 'gameWorld' && path[1] === 'locations' && path[3] === 'thingIds'
    || path.length === 3 && path[0] === 'things' && path[2] === 'containedThingIds';

/** Complete detached reference preflight for retiring reviewed physical stacks. */
class ItemFamilyReferenceIndex {
    static isNativeLedgerPath(path) { return nativeLedgerPath(path); }

    constructor(snapshot, { holderLedgers = null } = {}) {
        if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)
            || !snapshot.things || typeof snapshot.things !== 'object' || Array.isArray(snapshot.things)) {
            throw new TypeError('ItemFamilyReferenceIndex requires a complete Utils.serializeGameState-equivalent snapshot with a things map.');
        }
        this.snapshot = freeze(clone(snapshot));
        this.things = new Map(Object.entries(this.snapshot.things).filter(([, thing]) => thing && typeof thing === 'object'));
        this.exact = new Map(); this.keys = new Map(); this.nameSelectors = [];
        this.compound = []; this.compoundKeys = []; this.idCache = new Map(); this.ledgers = new Map(); this.membership = new Map();
        const ledgersByHolder = new Map();
        const addLedger = (holder, path, explicitValues) => {
            const ids = valueAt(this.snapshot, path);
            if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !id)) fail(path, 'A holder ledger must be an array of exact existing Thing IDs.', 'Capture the native holder ledger without substituting item DTOs or names.');
            if (explicitValues !== undefined && !equal(ids, explicitValues)) fail(path, 'The supplied holder ledger disagrees with the serialized source.', 'Capture both from the same unchanged game before reviewing.');
            if (!holder || !['player', 'npc', 'barter', 'container', 'location'].includes(holder.type) || typeof holder.id !== 'string' || !holder.id) fail(path, 'The holder type/identity is missing.', 'Supply the authoritative real holder for this ledger.');
            if (new Set(ids).size !== ids.length) fail(path, 'A native holder ledger contains duplicate Thing IDs.', 'Repair the duplicate membership before physical consolidation.');
            const key = pathKey(path);
            const prior = this.ledgers.get(key);
            if (prior && !sameHolder(prior.holder, holder)) fail(path, 'The same ledger has conflicting holder identities.', 'Resolve one authoritative holder before proceeding.');
            if (prior) return;
            const holderIdentity = JSON.stringify([holder.type, holder.id]);
            if (ledgersByHolder.has(holderIdentity)) fail(path, 'The same real holder is represented by multiple authoritative ledgers.', 'Capture its one canonical membership ledger; omit mirrored detail lists from holder descriptors.');
            ledgersByHolder.set(holderIdentity, key);
            const ledger = { holder: clone(holder), path: [...path], ids: [...ids] };
            this.ledgers.set(key, ledger);
            for (const id of ids) {
                const values = this.membership.get(id) || []; values.push(ledger); this.membership.set(id, values);
            }
        };
        for (const [id, actor] of Object.entries(this.snapshot.players || {})) {
            if (Array.isArray(actor?.inventory)) addLedger({ type: actor.isNPC ? 'npc' : 'player', id }, ['players', id, 'inventory']);
            if (Array.isArray(actor?.barterInventory)) addLedger({ type: 'barter', id }, ['players', id, 'barterInventory']);
        }
        for (const [id, location] of Object.entries(this.snapshot.gameWorld?.locations || {})) {
            if (Array.isArray(location?.thingIds)) addLedger({ type: 'location', id }, ['gameWorld', 'locations', id, 'thingIds']);
        }
        for (const [id, thing] of this.things) {
            if (Array.isArray(thing.containedThingIds)) addLedger({ type: 'container', id }, ['things', id, 'containedThingIds']);
        }
        if (holderLedgers !== null) {
            if (!Array.isArray(holderLedgers)) throw new TypeError('holderLedgers must be explicit {holder,path,thingIds?} descriptors.');
            holderLedgers.forEach(ledger => {
                if (!Array.isArray(ledger?.path) || !ledger.path.length) throw new TypeError('Each explicit holder ledger requires its exact snapshot path.');
                addLedger(ledger.holder, ledger.path, ledger.thingIds);
            });
        }
        const visit = (value, path = [], field = '', parent = null) => {
            if (path.length && EXCLUDED_ROOTS.has(path[0])) return;
            if (path[0] === 'metadata' && ['idCounters', 'idNameCounters'].includes(path[1])) return;
            if (typeof value === 'string') {
                const key = fieldKey(field);
                const narrative = NARRATIVE_FIELDS.has(key) || /(?:description|prose|summary|text|prompt|notes|guidance)$/iu.test(key) || (key === 'name' && !itemNameTyped(parent) && !embeddedThing(parent, path));
                if (narrative || canonicalThingPath(path) || canonicalThingName(path)) return;
                const entry = { path: [...path], field, parent, value };
                const values = this.exact.get(value) || []; values.push(entry); this.exact.set(value, values);
                this.compound.push(entry);
                if (NAME_FIELDS.has(key) || ID_FIELDS.has(key) || (['name', 'entityname'].includes(key) && (itemNameTyped(parent) || embeddedThing(parent, path)))
                    || /(?:item|thing|weapon|ammo|ingredient|equipment|object|selector)/iu.test(field)) this.nameSelectors.push(entry);
                return;
            }
            if (!value || typeof value !== 'object') return;
            if (Array.isArray(value)) { value.forEach((child, index) => visit(child, [...path, index], field, value)); return; }
            for (const [key, child] of Object.entries(value)) {
                if (!(path.length === 1 && path[0] === 'things')) {
                    const entry = { path: [...path, key], value: key };
                    const values = this.keys.get(key) || []; values.push(entry); this.keys.set(key, values); this.compoundKeys.push(entry);
                }
                visit(child, [...path, key], key, value);
            }
        };
        visit(this.snapshot);
    }

    holderFor(thingId) {
        const memberships = this.membership.get(thingId) || [];
        if (memberships.length !== 1) fail(`things.${thingId}.holder`, `This Thing has ${memberships.length} authoritative holder memberships.`, 'Resolve one real native holder before retiring or redirecting the stack.');
        return clone(memberships[0].holder);
    }

    entriesFor(thingId) {
        if (this.idCache.has(thingId)) return this.idCache.get(thingId);
        const escaped = thingId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const token = new RegExp(`(^|[^\\p{L}\\p{N}_])${escaped}($|[^\\p{L}\\p{N}_])`, 'u');
        const entries = [...(this.exact.get(thingId) || [])];
        for (const entry of this.compound) if (entry.value !== thingId && token.test(entry.value)) entries.push({ ...entry, compound: true });
        for (const entry of this.keys.get(thingId) || []) entries.push({ ...entry, mapKey: true });
        for (const entry of this.compoundKeys) if (entry.value !== thingId && token.test(entry.value)) entries.push({ ...entry, mapKey: true, compound: true });
        this.idCache.set(thingId, entries);
        return entries;
    }

    isProtected(entry) {
        const path = entry.path;
        if (path[0] === 'players' && path.includes('gear')) return true;
        if (path[0] !== 'things') return false;
        return ['installedmoduleids', 'moduleinstalledonitemid', 'containerid'].includes(fieldKey(entry.field));
    }

    supportedId(entry) {
        const key = fieldKey(entry.field);
        if (entry.compound || entry.mapKey) return false;
        if (entry.path[0] === 'generatedImages' && entry.path.length === 3 && key === 'entityid') return true;
        if (salvageHistoryIdEntry(entry)) return true;
        if (this.ledgers.has(pathKey(entry.path.slice(0, -1)))) return true;
        if (ID_FIELDS.has(key) || NAME_FIELDS.has(key)) return true;
        if (ID_LIST_FIELDS.has(key) && typeof entry.path.at(-1) === 'number') return true;
        if (['entityid', 'sourceid', 'targetid', 'objectid'].includes(key) && itemTyped(entry.parent)) return true;
        return key === 'id' && embeddedThing(entry.parent, entry.path);
    }

    historicalOutputIdsPath(path) {
        if (salvageHistoryIdsPath(path)) return true;
        if (path.length !== 4 || path[0] !== 'chatHistory' || !Number.isInteger(path[1])
            || path[2] !== 'metadata' || path[3] !== 'itemIds') return false;
        const entry = this.snapshot.chatHistory?.[path[1]];
        return entry?.type === 'container-transfer' && Array.isArray(entry.metadata?.itemIds)
            && Array.isArray(entry.metadata?.itemNames)
            && entry.metadata.itemIds.length === entry.metadata.itemNames.length;
    }

    assertSupportedLiveEdit(edit) {
        const path = edit?.path;
        if (!Array.isArray(path)) throw new TypeError('A checked reference edit needs its exact snapshot path.');
        if (nativeLedgerPath(path)) return true;
        if (path[0] === 'chatHistory' && Number.isInteger(path[1]) && path.length >= 3) return true;
        if (path[0] === 'generatedImages' && typeof path[1] === 'string'
            && path.length === 3 && path[2] === 'entityId') return true;
        if (path[0] === 'things' && typeof path[1] === 'string' && path[2] === 'metadata'
            && path.length >= 4) return true;
        unsafeRedirect(path, 'This structured reference has no safe live mutation adapter.',
            'Keep its source item separate or add a checked native adapter for this exact field before migration.');
    }

    assertRedirectSafe(fromThingId, toThingId) {
        if (typeof fromThingId !== 'string' || typeof toThingId !== 'string' || fromThingId === toThingId
            || !this.things.has(fromThingId) || !this.things.has(toThingId)) fail('redirects', 'A redirect needs distinct existing source and survivor Thing IDs.', 'Select a current compatible source and holder-local survivor.');
        const fromHolder = this.holderFor(fromThingId), toHolder = this.holderFor(toThingId);
        if (!sameHolder(fromHolder, toHolder)) fail(`things.${fromThingId}.holder`, 'A redirect would cross real holders.', 'Choose a survivor in the same holder; never teleport a stack during migration.');
        for (const entry of this.entriesFor(fromThingId)) {
            if (this.isProtected(entry)) unsafeRedirect(entry.path, 'This source has a live equipment, installed-module or container-owner reference.', 'Keep this protected stack separate or explicitly resolve the equipment, installation or contents before consolidation.');
            if (!this.supportedId(entry)) unsafeRedirect(entry.path, entry.compound ? 'This structured string embeds the source ID in an unsupported compound reference.' : entry.mapKey ? 'This map uses the source ID as an unsupported key.' : 'This field contains an unsupported exact Thing reference.', 'Keep the source stack separate or add an explicit native reference mapping for this field; prose and arbitrary strings are never rewritten.');
            const parentPath = entry.path.slice(0, -1);
            if (typeof entry.path.at(-1) === 'number' && !this.ledgers.has(pathKey(parentPath))
                && !this.historicalOutputIdsPath(parentPath)) {
                const array = valueAt(this.snapshot, parentPath);
                if (array.includes(toThingId)) unsafeRedirect(entry.path, 'Redirecting this selection list would create a duplicate survivor reference with unknown quantity semantics.', 'Resolve the structured selection explicitly before consolidating these stacks.');
            }
        }
        return true;
    }

    nameEntries(originalName, thingId) {
        const matches = [...this.things].filter(([, thing]) => normalized(thing.name) === normalized(originalName)).map(([id]) => id);
        const entries = [];
        for (const [key, values] of this.keys) if (normalized(key) === normalized(originalName)) {
            for (const entry of values) if (entry.path.some(segment => typeof segment === 'string' && /(?:item|thing|weapon|ammo|ingredient|equipment|object|selector)/iu.test(segment))) {
                fail(entry.path, 'This structured map selects an item by an unsupported name key.', 'Resolve this map to exact Thing IDs through its native owner before applying distinct-name mappings.');
            }
        }
        for (const entry of this.nameSelectors) {
            if (normalized(entry.value) !== normalized(originalName)) continue;
            const key = fieldKey(entry.field);
            if (this.things.has(entry.value) && !key.endsWith('name') && this.supportedId(entry)) continue;
            const supported = NAME_FIELDS.has(key) || ID_FIELDS.has(key) || (['name', 'entityname'].includes(key) && (itemNameTyped(entry.parent) || embeddedThing(entry.parent, entry.path)));
            if (!supported) fail(entry.path, 'This structured field names the item through an unsupported selector.', 'Resolve the field to an exact existing Thing ID through a supported native selector before renaming; never rewrite prose.');
            const parent = entry.parent;
            const associated = key.startsWith('source') ? ['sourceitemid', 'sourcethingid']
                : key.startsWith('target') ? ['targetitemid', 'targetthingid']
                    : key.startsWith('ammo') ? ['ammoitemid', 'ammunitionitemid']
                        : key.startsWith('weapon') ? ['weaponitemid', 'itemid', 'thingid']
                            : key.startsWith('selected') ? ['selecteditemid', 'selectedthingid']
                                : ['itemid', 'thingid', ...(itemTyped(parent) ? ['entityid'] : [])];
            const explicitIds = parent && !Array.isArray(parent) ? Object.entries(parent)
                .filter(([name, value]) => associated.includes(fieldKey(name)) && this.things.has(value)).map(([, value]) => value) : [];
            if (typeof parent?.id === 'string' && embeddedThing(parent, entry.path) && this.things.has(parent.id)) explicitIds.push(parent.id);
            const exact = [...new Set(explicitIds)];
            if (exact.length > 1) fail(entry.path, 'This name selector has multiple different exact item IDs.', 'Resolve which exact record this field refers to before renaming.');
            if (exact.length === 1 && exact[0] !== thingId) continue;
            if (!exact.length && matches.length !== 1) fail(entry.path, 'This name-only reference matches multiple existing Things, holders, levels or rarities.', 'Choose its exact Thing ID in the native structured selector before applying a distinct-name mapping; do not guess a keeper.');
            entries.push(entry);
        }
        return entries;
    }

    assertNameMappingSafe(originalName, newName, thingId) {
        const thing = this.things.get(thingId);
        if (!thing || normalized(thing.name) !== normalized(originalName) || typeof newName !== 'string' || !newName.trim()) fail('nameMapping', 'The exact source item, original name or proposed name is invalid.', 'Use this saved Thing ID and its unchanged original name, with one reviewed distinct new name.');
        this.nameEntries(originalName, thingId);
        return true;
    }

    prepareRedirects(redirects) {
        if (!Array.isArray(redirects)) throw new TypeError('prepareRedirects requires exact {fromThingId,toThingId} mappings.');
        const mapping = new Map();
        for (const redirect of redirects) {
            if (mapping.has(redirect.fromThingId)) fail('redirects', 'One source ID has multiple staged redirects.', 'Provide one holder-local survivor per retired source.');
            this.assertRedirectSafe(redirect.fromThingId, redirect.toThingId);
            mapping.set(redirect.fromThingId, redirect.toThingId);
        }
        if ([...mapping.values()].some(id => mapping.has(id))) fail('redirects', 'A staged survivor would itself be retired.', 'Use one final surviving Thing ID for each holder-local consolidation partition.');
        for (const [fromThingId] of mapping) for (const entry of this.entriesFor(fromThingId)) {
            const parentPath = entry.path.slice(0, -1);
            if (typeof entry.path.at(-1) !== 'number' || this.ledgers.has(pathKey(parentPath))
                || this.historicalOutputIdsPath(parentPath)) continue;
            const original = valueAt(this.snapshot, parentPath);
            const after = original.map(id => mapping.get(id) || id);
            if ([...mapping.values()].some(id => after.filter(value => value === id).length > 1 && original.filter(value => value === id).length < after.filter(value => value === id).length)) {
                unsafeRedirect(parentPath, 'The combined redirects would create duplicate selected-item references with unknown quantity semantics.', 'Resolve this structured selection explicitly before consolidating these stacks.');
            }
        }
        const edits = new Map();
        for (const [fromThingId, toThingId] of mapping) for (const entry of this.entriesFor(fromThingId)) {
            if (entry.path[0] === 'things' && mapping.has(entry.path[1])) continue; // Entire retired records are removed by the transaction.
            const ledger = this.ledgers.get(pathKey(entry.path.slice(0, -1)));
            if (ledger) {
                const after = ledger.ids.filter(id => !mapping.has(id));
                edits.set(pathKey(ledger.path), { op: 'replace', path: [...ledger.path], before: clone(ledger.ids), after });
            } else edits.set(pathKey(entry.path), { op: 'replace', path: [...entry.path], before: entry.value, after: toThingId });
        }
        return freeze([...edits.values()]);
    }

    prepareNameMappings(mappings) {
        if (!Array.isArray(mappings)) throw new TypeError('prepareNameMappings requires {originalName,newName,thingId} mappings.');
        const edits = new Map();
        for (const { originalName, newName, thingId } of mappings) {
            this.assertNameMappingSafe(originalName, newName, thingId);
            for (const entry of this.nameEntries(originalName, thingId)) {
                const key = pathKey(entry.path);
                const prior = edits.get(key);
                if (prior && prior.after !== newName) fail(entry.path, 'Two proposed names would rewrite the same structured reference differently.', 'Resolve its exact original Thing ID before committing.');
                edits.set(key, { op: 'replace', path: [...entry.path], before: entry.value, after: newName });
            }
        }
        return freeze([...edits.values()]);
    }
}

module.exports = ItemFamilyReferenceIndex;
