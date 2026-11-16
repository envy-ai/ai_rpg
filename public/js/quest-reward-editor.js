(() => {
    'use strict';
    const presentation = () => window.QuestRewardPresentation;
    const node = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };
    let optionsPromise;
    function loadOptions() {
        if (!optionsPromise) optionsPromise = presentation().request('/api/quests/reward-benefit-options').finally(() => { optionsPromise = null; });
        return optionsPromise;
    }
    function field(parent, label, type = 'text', value = '') {
        const control = window.AIRPG_WIDGETS.createField({ label, type, value, className: 'form-group quest-edit-row-field' });
        if (type === 'number') control.input.step = 'any';
        parent.append(control.field); return control;
    }
    function select(parent, label, options = [], value = '') {
        const control = field(parent, label, 'select');
        let pendingValue = value;
        control.setOptions = options => {
            const current = control.input.value || pendingValue;
            pendingValue = '';
            const placeholder = node('option', '', 'Choose…'); placeholder.value = ''; control.input.replaceChildren(placeholder);
            const all = options.slice();
            if (current && !all.some(option => option.id === current)) all.unshift({ id: current, label: `${current} (saved selection)` });
            for (const option of all) { const el = node('option', '', option.label || `${option.name || option.id} · ${option.id}`); el.value = option.id; control.input.append(el); }
            control.input.value = current;
        };
        control.setOptions(options); return control;
    }
    function setupRow(owner, reward, quest, kind) {
        const row = node('div', 'quest-edit-reward-row quest-edit-reward-row--typed');
        const lifetime = new AbortController();
        const disposers = [];
        const heading = node('strong', '', kind); row.append(heading);
        const content = node('div', 'quest-reward-fields'); row.append(content);
        const preview = node('p', 'help-text'); preview.setAttribute('role', 'status');
        const remove = node('button', 'btn btn-link btn-sm', 'Remove'); remove.type = 'button';
        const prepare = node('button', 'btn btn-secondary btn-sm', 'Prepare reward preview'); prepare.type = 'button';
        const locked = presentation().isCommitted(quest, reward) || (kind === 'Large item' && Object.values(quest.largeItemDeliveries || {}).some(delivery => delivery.rewardId === reward.id));
        let value = reward.id ? structuredClone(reward) : null;
        let dirty = !value;
        let editRevision = 0;
        content.addEventListener('input', () => { editRevision += 1; dirty = true; preview.textContent = 'Reward changed. Prepare its preview before saving.'; }, { signal: lifetime.signal });
        content.addEventListener('change', () => { editRevision += 1; dirty = true; }, { signal: lifetime.signal });
        const state = { kind: 'typed', row, reward, content, preview, locked, disposers, signal: lifetime.signal, prepare: null, read: () => {
            if (!value || dirty) throw new Error(`${kind}: prepare the changed reward before saving.`);
            return structuredClone(value);
        }};
        state.install = (next, safe) => { value = next; reward.id = next.id; dirty = false; preview.textContent = kind === 'Large item' ? `${safe.name} · ${safe.rarity || ''}${safe.level !== undefined ? ` · Level ${safe.level}` : ''} · ${(safe.capabilities || []).map(presentation().describeCapability).join(', ')} · Choose delivery location on completion` : presentation().describeBenefit(safe); };
        state.prepareRequest = async (url, body) => {
            if (!dirty && value) return;
            if (locked) throw new Error('Committed reward identity and definition cannot be changed.');
            prepare.disabled = true;
            const requestedRevision = editRevision;
            try {
                const data = await presentation().request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                if (lifetime.signal.aborted) return;
                if (requestedRevision !== editRevision) throw new Error('Reward fields changed while its preview was being prepared. Review the current fields and prepare again.');
                const prepared = data.benefit || data.reward;
                if (!prepared || !data.preview) throw new Error('Reward preparation must return its canonical reward and safe preview.');
                if (reward.id) prepared.id = reward.id;
                state.install(prepared, data.preview);
            } finally { if (!lifetime.signal.aborted) prepare.disabled = false; }
        };
        prepare.addEventListener('click', () => state.prepare().catch(error => window.AIRPG_PAGE_FEEDBACK.showError(error, { returnFocus: prepare })), { signal: lifetime.signal });
        row.append(preview, prepare, remove);
        owner.add(row, () => state, { removeButton: remove, dispose: () => { lifetime.abort(); disposers.forEach(dispose => dispose()); window.AIRPG_WIDGETS.ReaderRows.destroyWithin(content); } });
        if (locked) { remove.disabled = true; prepare.hidden = true; preview.textContent = 'Committed reward — identity and definition are locked.'; }
        else if (value) preview.textContent = presentation().describeBenefit(reward, quest.rewardBenefitResults?.[reward.id]);
        state.finish = () => { if (locked) for (const input of content.querySelectorAll('input, select, textarea, button')) input.disabled = true; };
        return state;
    }
    function addBenefitRow(owner, type, reward = {}, quest = {}) {
        const supported = ['technique-learn', 'technique-upgrade', 'faction-favor', 'individual-favor', 'property'];
        const state = setupRow(owner, reward, quest, type);
        if (!supported.includes(type)) {
            state.preview.textContent = `${presentation().describeBenefit(reward)} · Saved entry preserved.`;
            state.row.querySelector('.btn-secondary').hidden = true;
            state.prepare = async () => {};
            return state;
        }
        const form = state.content;
        const label = field(form, 'Reward label', 'text', reward.label || '');
        const description = field(form, 'Description', 'textarea', reward.description || '');
        const common = () => ({ type, ...(reward.id ? { id: reward.id } : {}), label: label.input.value.trim(), ...(description.input.value.trim() ? { description: description.input.value.trim() } : {}) });
        const target = select(form, type === 'property' ? 'Property' : type.endsWith('favor') ? 'Provider' : 'Technique', [], (type.endsWith('favor') ? reward.factionId || reward.providerCharacterId : reward.targetId) || '');
        let build;
        if (type.startsWith('technique-')) {
            const mode = type === 'technique-learn' ? select(form, 'Learning source', [{ id: 'existing', name: 'Known catalogue technique' }, { id: 'novel', name: 'New detached technique' }], 'existing') : null;
            const xml = mode ? field(form, 'New discipline and technique XML (native technique schema)', 'textarea') : null;
            const novelRoot = mode ? node('div', 'quest-reward-novel-technique') : null;
            let readNovel = null;
            let novelFormat;
            if (mode) {
                novelFormat = select(form, 'New technique authoring', [{ id: 'native', name: 'Native technique editor' }, { id: 'xml', name: 'Native definition XML' }], 'native');
                form.append(novelRoot);
                const techniqueName = field(novelRoot, 'Technique name');
                const techniqueDescription = field(novelRoot, 'Technique description', 'textarea');
                const semanticKey = field(novelRoot, 'Semantic identity');
                const discipline = select(novelRoot, 'Parent discipline');
                const newDisciplineName = field(novelRoot, 'New discipline title');
                const newDisciplineDescription = field(novelRoot, 'New discipline description', 'textarea');
                const publicAccess = select(novelRoot, 'New discipline access', [{ id: 'false', name: 'Private' }, { id: 'true', name: 'Public' }], 'false');
                const mechanicsRoot = node('div', 'techniques-editor-section'); novelRoot.append(mechanicsRoot);
                const sourceReason = field(novelRoot, 'Story source / authoring reason', 'textarea');
                const syncDiscipline = () => { const isNew = discipline.input.value === '__new'; newDisciplineName.field.hidden = !isNew; newDisciplineDescription.field.hidden = !isNew; publicAccess.field.hidden = !isNew; };
                discipline.input.addEventListener('change', syncDiscipline, { signal: state.signal });
                const actorId = window.currentPlayerData?.id;
                window.TechniqueCatalogue.load(actorId, { signal: state.signal }).then(data => {
                    if (state.signal.aborted) return;
                    discipline.setOptions([...(data.disciplines || []), { id: '__new', name: 'New discipline' }]);
                    syncDiscipline();
                    const baseline = { revision: 1, target: { kind: 'self', allowDead: false }, check: { kind: 'automatic' }, costs: [], effects: [], acquisitionRequirements: [], useRequirements: [] };
                    const readMechanics = window.TechniqueMechanicsEditor.editor(mechanicsRoot, baseline, data.formulaVariables, data);
                    readNovel = () => {
                        const provenance = { kind: 'story', reason: sourceReason.input.value.trim() };
                        return { candidate: { name: techniqueName.input.value.trim(), description: techniqueDescription.input.value.trim(), semanticKey: semanticKey.input.value.trim(), aliases: [], provenance, revisions: [readMechanics()], ...(discipline.input.value !== '__new' ? { disciplineId: discipline.input.value } : {}) }, ...(discipline.input.value === '__new' ? { candidateDiscipline: { name: newDisciplineName.input.value.trim(), description: newDisciplineDescription.input.value.trim(), accessRequirements: [], publicAccess: publicAccess.input.value === 'true', provenance } } : {}) };
                    };
                    state.finish();
                }).catch(error => { if (!state.signal.aborted) window.AIRPG_PAGE_FEEDBACK.showError(error); });
                syncDiscipline();
            }
            const upgradeMode = type === 'technique-upgrade' ? select(form, 'Upgrade kind', [{ id: 'managed', name: 'Additional managed increment' }, { id: 'custom', name: 'Explicit custom change' }], 'managed') : null;
            const step = upgradeMode ? select(form, 'Saved policy step') : null;
            const component = upgradeMode ? select(form, 'Effect component') : null;
            const customKind = upgradeMode ? select(form, 'Custom change', [{ id: 'effect-magnitude', name: 'Effect magnitude' }, { id: 'fixed-cost', name: 'Fixed cost' }], 'effect-magnitude') : null;
            const cost = upgradeMode ? select(form, 'Fixed cost component') : null;
            const amount = upgradeMode ? field(form, 'New custom amount', 'number') : null;
            form.append(node('p', 'help-text', type === 'technique-learn' ? 'Includes explicit discipline access. Quest learning bypasses acquisition prerequisites; use requirements remain in effect.' : 'Grants one additional compatible increment and explicit discipline access.'));
            let techniques = [];
            const sync = () => {
                if (mode) {
                    const novel = mode.input.value === 'novel';
                    xml.field.hidden = !novel || novelFormat.input.value !== 'xml'; target.field.hidden = novel;
                    novelRoot.hidden = !novel || novelFormat.input.value !== 'native'; novelFormat.field.hidden = !novel;
                }
                if (upgradeMode) {
                    const technique = techniques.find(t => t.id === target.input.value);
                    step.setOptions((technique?.upgrade?.steps || []).map(s => ({ ...s, name: s.label || s.description || s.id })));
                    component.setOptions((technique?.upgrade?.effects || []).map(s => ({ ...s, name: s.name || s.kind || s.id })));
                    cost.setOptions((technique?.upgrade?.costs || []).map(s => ({ id: String(s.costIndex), name: s.resource || s.name || `Cost ${s.costIndex}` })));
                    step.field.hidden = upgradeMode.input.value !== 'managed'; customKind.field.hidden = upgradeMode.input.value !== 'custom';
                    amount.field.hidden = upgradeMode.input.value !== 'custom'; cost.field.hidden = upgradeMode.input.value !== 'custom' || customKind.input.value !== 'fixed-cost';
                    component.field.hidden = upgradeMode.input.value === 'custom' && customKind.input.value === 'fixed-cost';
                }
            };
            [mode, novelFormat, target, upgradeMode, customKind].filter(Boolean).forEach(control => control.input.addEventListener('change', sync, { signal: state.signal }));
            loadOptions().then(data => { if (state.signal.aborted) return; techniques = data.techniques || []; target.setOptions(techniques.filter(t => type === 'technique-learn' || t.known)); sync(); state.finish(); }).catch(error => { if (!state.signal.aborted) window.AIRPG_PAGE_FEEDBACK.showError(error); });
            sync();
            build = () => {
                if (mode?.input.value === 'novel') {
                    if (novelFormat.input.value === 'xml') return { ...common(), disciplineXml: xml.input.value };
                    if (!readNovel) throw new Error('Native technique authoring is still loading; wait for its controls before preparing.');
                    return { ...common(), ...readNovel() };
                }
                if (!target.input.value) throw new Error(`${type}.targetId: choose an exact technique.`);
                if (!upgradeMode) return { ...common(), targetId: target.input.value };
                const custom = upgradeMode.input.value === 'custom';
                return { ...common(), targetId: target.input.value, ...(custom ? { customChange: { kind: customKind.input.value, ...(customKind.input.value === 'fixed-cost' ? { costIndex: Number(cost.input.value) } : { effectId: component.input.value }), amount: Number(amount.input.value) } } : { improvement: { stepId: step.input.value, ...(component.input.value ? { effectId: component.input.value } : {}) } }) };
            };
        } else if (type.endsWith('favor')) {
            const source = select(form, 'Favor source', [{ id: 'existing', name: 'Existing definition' }, { id: 'new', name: 'New repeatable service' }], 'existing');
            const favor = select(form, 'Exact favor', [], reward.targetId || reward.favorId || '');
            const beneficiary = select(form, 'Beneficiary', [], reward.beneficiaryCharacterId || '');
            const evidence = field(form, 'Established commitment / reason', 'textarea', reward.reason || '');
            const newRoot = node('div', 'quest-reward-new-favor'); form.append(newRoot);
            // Reuse the live faction/individual definition editor and its native effect inputs.
            window.FactionEditor.appendFavorRow(newRoot, { availability: { kind: 'quest-grant' } }, { providerKind: type === 'individual-favor' ? 'individual' : 'faction' });
            let providers = [];
            const sync = () => {
                newRoot.hidden = source.input.value !== 'new'; favor.field.hidden = !newRoot.hidden;
                const provider = providers.find(p => p.id === target.input.value);
                favor.setOptions(provider?.favors || []);
            };
            source.input.addEventListener('change', sync, { signal: state.signal }); target.input.addEventListener('change', sync, { signal: state.signal });
            loadOptions().then(data => { if (state.signal.aborted) return; providers = type === 'individual-favor' ? data.individualProviders || [] : data.factions || []; target.setOptions(providers); beneficiary.setOptions((data.recipients || []).filter(c => !c.isDead)); sync(); state.finish(); }).catch(error => { if (!state.signal.aborted) window.AIRPG_PAGE_FEEDBACK.showError(error); });
            sync();
            build = () => ({ ...common(), [type === 'individual-favor' ? 'providerCharacterId' : 'factionId']: target.input.value, ...(beneficiary.input.value ? { beneficiaryCharacterId: beneficiary.input.value } : {}), ...(source.input.value === 'existing' ? { existingFavor: { favorId: favor.input.value } } : { newFavor: window.FactionEditor.collectFavorsFrom(newRoot)[0] }), reason: evidence.input.value.trim() });
        } else {
            const kind = select(form, 'Property kind', [{ id: 'location', name: 'Location' }, { id: 'region', name: 'Region' }], reward.subtype || 'location');
            const recipient = select(form, 'Recipient character', [], reward.recipientCharacterId || '');
            const authority = select(form, 'Established authority', ['owner-consent', 'delegated-authority', 'adjudication', 'explicit-seizure'].map(id => ({ id, name: id })), reward.authority || 'owner-consent');
            const reason = field(form, 'Ownership evidence / reason', 'textarea', reward.reason || '');
            let properties = [];
            const sync = () => target.setOptions(properties.filter(p => p.kind === kind.input.value).map(p => ({ ...p, label: `${p.name} · ${p.id}${p.isStub ? ' · Stub' : ''}${p.owner?.ownerCharacterId ? ` · Owner: ${p.owner.ownerIdentity?.name || p.owner.ownerCharacterId}` : ' · Unowned'}` })));
            kind.input.addEventListener('change', () => { target.input.value = ''; sync(); }, { signal: state.signal });
            loadOptions().then(data => { if (state.signal.aborted) return; properties = data.properties || []; recipient.setOptions((data.recipients || []).filter(c => !c.isDead)); sync(); state.finish(); }).catch(error => { if (!state.signal.aborted) window.AIRPG_PAGE_FEEDBACK.showError(error); });
            form.append(node('p', 'help-text', 'Direct ownership only. A region grant does not change its locations’ owners. The giver must have the established authority to grant this property.'));
            build = () => ({ ...common(), subtype: kind.input.value, targetId: target.input.value, recipientCharacterId: recipient.input.value, authority: authority.input.value, reason: reason.input.value.trim() });
        }
        state.prepare = () => state.prepareRequest('/api/quests/reward-benefits/prepare', build());
        state.finish(); return state;
    }
    function addLargeRow(owner, reward = {}, quest = {}) {
        const state = setupRow(owner, reward, quest, 'Large item');
        const name = field(state.content, 'Large item name', 'text', reward.name || '');
        const description = field(state.content, 'Description / generation request', 'textarea', reward.description || '');
        const rarity = select(state.content, 'Rarity', (window.rarityDefinitions || []).map(r => ({ id: r.id || r.name, name: r.name || r.id })), reward.rarity || '');
        const level = field(state.content, 'Absolute item level', 'number', reward.level ?? '');
        const flags = {};
        for (const [key, text] of Object.entries({ isCraftingStation: 'Crafting station', isProcessingStation: 'Processing station', isHarvestable: 'Harvest point', isContainer: 'Container', isSalvageable: 'Salvageable', requiresCheckToOpen: 'Check required to open', isVehicle: 'Vehicle' })) {
            const control = field(state.content, text, 'checkbox'); control.input.checked = Boolean(reward.capabilities?.includes(key)); flags[key] = control.input;
        }
        const xml = field(state.content, 'Native Thing definition XML (optional detailed authoring)', 'textarea');
        state.prepare = () => state.prepareRequest('/api/quests/large-item-rewards/prepare', { seed: { ...(reward.id ? { id: reward.id } : {}), name: name.input.value.trim(), description: description.input.value.trim(), ...(rarity.input.value ? { rarity: rarity.input.value } : {}), ...(level.input.value.trim() ? { level: Number(level.input.value) } : {}), ...Object.fromEntries(Object.entries(flags).map(([key, input]) => [key, input.checked])), ...(xml.input.value.trim() ? { definitionXml: xml.input.value } : {}) } });
        state.finish(); return state;
    }
    window.QuestRewardEditor = { addBenefitRow, addLargeRow };
})();
