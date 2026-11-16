(() => {
    'use strict';
    const node = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };
    const request = (...args) => window.QuestRewardPresentation.request(...args);
    const ownerLabel = ownership => {
        if (!ownership?.ownerCharacterId) return 'Unowned';
        const display = ownership.ownerDisplay;
        return `${display?.name || ownership.ownerIdentity?.name || ownership.ownerCharacterId} · ${ownership.ownerCharacterId}${display?.status && display.status !== 'living' ? ` · ${display.status}` : ''}`;
    };
    const editors = new WeakMap();
    function mountEditor(root, kind, id, { contextOwner = null, regionEntry = false } = {}) {
        editors.get(root)?.destroy();
        root.replaceChildren();
        let destroyed = false, picker, ownership, choices;
        const heading = node('h4', '', regionEntry ? 'Pending region ownership' : 'Direct character ownership');
        const ownerRoot = node('div'); ownerRoot.dataset.label = 'Direct character owner';
        const caption = node('label', 'form-group'); caption.append(node('span', '', 'Direct character owner'), ownerRoot);
        const status = node('p', 'help-text', 'Loading ownership…'); status.setAttribute('role', 'status');
        const reason = window.AIRPG_WIDGETS.createField({ label: 'Administrative change reason', type: 'text', value: 'Administrative ownership change from the property editor.', className: 'form-group' });
        const release = node('button', 'btn btn-secondary btn-sm', 'Release ownership'); release.type = 'button'; release.disabled = true;
        root.append(heading, caption, status, reason.field, release);
        if (kind === 'region') root.append(node('p', 'help-text', 'Owning this region does not change ownership of its locations or child regions.'));
        if (contextOwner?.ownerCharacterId) root.append(node('p', 'help-text', `Containing region owner (context only): ${ownerLabel(contextOwner)}`));
        const ready = Promise.all([request('/api/character-ownership/options'), request(`/api/character-ownership/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`)]).then(([options, result]) => {
            if (destroyed) return;
            ownership = result.ownership;
            choices = new Map(options.characters.filter(character => !character.isDead || character.id === ownership.ownerCharacterId).map(character => [`${character.name} · ${character.id}${character.isNPC ? ' · NPC' : ' · Player'}${character.isDead ? ' · Deceased' : ''}`, character.id]));
            let selected = [...choices].find(([, characterId]) => characterId === ownership.ownerCharacterId)?.[0] || '';
            if (ownership.ownerCharacterId && !selected) { selected = ownerLabel(ownership); choices.set(selected, ownership.ownerCharacterId); }
            picker = new window.AIRPG_WIDGETS.SearchableSelect(ownerRoot, { options: [...choices.keys()], value: selected, emptyLabel: 'Unowned', onChange: () => { status.textContent = 'Owner change will be checked and saved when you save this property.'; } });
            status.textContent = `Direct owner: ${ownerLabel(ownership)}`;
            release.disabled = !ownership.ownerCharacterId;
        });
        ready.catch(error => { if (!destroyed) { status.textContent = error.message; window.AIRPG_PAGE_FEEDBACK.showError(error); } });
        release.addEventListener('click', () => { picker.setValue(''); status.textContent = 'Ownership will be explicitly released when you save this property.'; });
        const controller = {
            ready,
            async save() {
                await ready;
                if (destroyed) throw new Error('Property editor was closed before ownership could be saved.');
                const recipientCharacterId = choices.get(picker.getValue()) || null;
                if (recipientCharacterId === ownership.ownerCharacterId) return;
                const result = await request(`/api/character-ownership/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ command: recipientCharacterId ? ownership.ownerCharacterId ? 'transfer' : 'gain' : 'release', ...(recipientCharacterId ? { recipientCharacterId } : {}), expectedRevision: ownership.revision, expectedOwnerCharacterId: ownership.ownerCharacterId, reason: reason.input.value.trim() }) });
                ownership = result.ownership;
                status.textContent = `Direct owner: ${ownerLabel(ownership)}`;
                return result;
            },
            destroy() { destroyed = true; picker?.destroy(); }
        };
        editors.set(root, controller); return controller;
    }
    const profiles = new WeakMap();
    function renderProfile(root, characterId) {
        profiles.get(root)?.destroy(); root.replaceChildren();
        let destroyed = false;
        const list = node('div', 'npc-view-list');
        const empty = node('p', 'npc-view-empty', 'Loading owned property…');
        root.append(node('h4', '', 'Owned locations and regions'), list, empty);
        const collection = new window.AIRPG_WIDGETS.CollectionView(list, { empty });
        request(`/api/characters/${encodeURIComponent(characterId)}/owned-properties`).then(data => {
            if (destroyed) return;
            collection.render({ items: data.properties, emptyText: 'No directly owned locations or regions.', renderItem: property => node('p', '', `${property.kind === 'region' ? 'Region' : 'Location'}: ${property.name} · ${property.id}${property.isStub ? ' · Stub' : ''}`) });
        }).catch(error => { if (!destroyed) { empty.textContent = error.message; window.AIRPG_PAGE_FEEDBACK.showError(error); } });
        const controller = { destroy() { destroyed = true; collection.destroy(); } };
        profiles.set(root, controller); return controller;
    }
    function mapLabel(name, ownership) {
        return `${name}${ownership?.ownerCharacterId ? `\nOwner: ${ownership.ownerDisplay?.name || ownership.ownerIdentity?.name || ownership.ownerCharacterId}` : ''}`;
    }
    function bindMapOwnership(cy, host) {
        const owner = {};
        const show = event => {
            const data = event.target.data();
            if (!data.characterOwnership?.ownerCharacterId && !data.regionCharacterOwnership?.ownerCharacterId) return;
            const lines = [data.name || data.label];
            if (data.characterOwnership) lines.push(`Direct character owner: ${ownerLabel(data.characterOwnership)}`);
            if (data.regionCharacterOwnership?.ownerCharacterId) lines.push(`Containing region owner (context only): ${ownerLabel(data.regionCharacterOwnership)}`);
            window.floatingTooltipController?.show(lines.join('\n'), event.originalEvent, { owner });
        };
        const move = event => window.floatingTooltipController?.move(event.originalEvent, { owner });
        const hide = () => window.floatingTooltipController?.hide({ owner });
        cy.on('mouseover', 'node', show); cy.on('mousemove', 'node', move); cy.on('mouseout', 'node', hide);
        host.own(() => { cy.off('mouseover', 'node', show); cy.off('mousemove', 'node', move); cy.off('mouseout', 'node', hide); hide(); });
    }
    window.CharacterPropertyUi = { mountEditor, renderProfile, ownerLabel, mapLabel, bindMapOwnership };
})();
