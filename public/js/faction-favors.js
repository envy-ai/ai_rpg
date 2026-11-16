(() => {
    'use strict';

    const STATUS_LABELS = {
        available: 'Available',
        cooldown: 'Recharging',
        'needs-presence': 'Needs presence',
        locked: 'Locked'
    };

    const state = {
        favors: [],
        enabled: true,
        selected: null,
        requestId: 0,
        pending: false, selectionGeneration: 0, itemPicker: null
    };

    const element = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    };

    const reportError = error => {
        console.error('Faction favor error:', error);
        window.AIRPG_PAGE_FEEDBACK?.showError(error);
    };

    async function fetchJson(url, options = {}) {
        const response = await fetch(url, { cache: 'no-store', ...options });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data?.success === false) {
            const error = new Error(data?.error || `Request failed: HTTP ${response.status}.`);
            if (data?.stack) error.stack = data.stack;
            throw error;
        }
        return data;
    }

    async function loadFavors({ includeLocked = false } = {}) {
        const data = await fetchJson(`/api/player/favors${includeLocked ? '?includeLocked=true' : ''}`);
        return { enabled: data.enabled !== false, favors: Array.isArray(data.favors) ? data.favors : [] };
    }

    const providerName = row => row.provider?.name || row.faction?.name || row.providerId;
    const providerKind = row => row.providerKind || 'faction';

    async function regenerateFavor(row, { isCurrent }) {
        if (providerKind(row) !== 'faction') throw new Error('Individual favor regeneration is not available; edit its definition in the character profile.');
        const confirmed = window.confirm(`Replace "${row.favor.name}" from ${row.faction.name} with a newly generated favor at the same tier? Its cooldown carries over and its icon is regenerated.`);
        if (!confirmed || !isCurrent()) return;
        const data = await fetchJson(`/api/factions/${encodeURIComponent(row.faction.id)}/favors/${encodeURIComponent(row.favor.id)}/regenerate`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({})
        });
        window.ActionImages?.forget('favor', row.favor.id);
        window.refreshFactions?.();
        await refresh();
        return data;
    }

    function createIcon(row) {
        if (window.ActionImages && window.renderEntityImage && row.favor?.id) {
            return window.ActionImages.create({
                entityType: 'favor',
                entityId: providerKind(row) === 'individual'
                    ? `individual:${row.providerId}:${row.favor.id}` : row.favor.id,
                imageId: row.favor.imageId || null,
                imagePrompt: row.favor.imagePrompt || '',
                name: row.favor.name,
                extraActions: providerKind(row) === 'faction' ? [{ label: 'Regenerate favor…', handler: context => regenerateFavor(row, context) }] : []
            });
        }
        return element('span', 'favor-icon-placeholder', '✦');
    }

    function describeStatus(row) {
        if (row.status === 'cooldown' && row.readyIn) return `Ready in ${row.readyIn}`;
        if (row.status === 'locked') return row.reason || row.requirementText || (row.tierLabel ? `Requires ${row.tierLabel}` : 'Access required');
        return STATUS_LABELS[row.status] || row.status;
    }

    function buildFavorCard(row, { onSelect = null, showFaction = true } = {}) {
        const card = element('div', `favor-card favor-card--${row.status}`);
        card.setAttribute('role', 'listitem');
        const icon = element('div', 'favor-card__icon');
        icon.append(createIcon(row));
        const copy = element('div', 'favor-card__copy');
        copy.append(element('div', 'favor-card__name', row.favor.name));
        if (showFaction) copy.append(element('div', 'favor-card__faction', `${providerName(row)} · ${providerKind(row) === 'individual' ? 'Individual' : 'Faction'}`));
        copy.append(element('div', 'favor-card__summary', row.favor.shortDescription));
        const meta = element('div', 'favor-card__meta');
        meta.append(element('span', `favor-card__status favor-card__status--${row.status}`, describeStatus(row)));
        meta.append(element('span', 'favor-card__cooldown', `Recharge: ${row.cooldown}`));
        copy.append(meta);
        if (row.accessSource) copy.append(element('div', 'help-text', row.accessSource === 'quest-grant' ? 'Quest access' : row.accessSource));
        if (row.requirementText) copy.append(element('div', 'help-text', row.requirementText));
        if (row.reason && row.status !== 'available') copy.append(element('div', 'help-text', row.reason));
        card.append(icon, copy);
        if (onSelect) {
            const use = element('button', 'btn btn-primary btn-sm favor-card__use', 'Use');
            use.type = 'button';
            use.disabled = row.status !== 'available';
            if (row.reason && use.disabled) use.title = row.reason;
            use.setAttribute('aria-label', `Use ${row.favor.name}`);
            use.addEventListener('click', () => {
                Promise.resolve().then(() => onSelect(row)).catch(reportError);
            });
            card.append(use);
        }
        return card;
    }

    // ----- Factions tab status list -----

    const statusCollections = new WeakMap();
    function getStatusCollection(container) {
        let collection = statusCollections.get(container);
        if (!collection) { collection = new window.AIRPG_WIDGETS.CollectionView(container, { disposeContent: root => window.ActionImages?.destroyWithin(root) }); statusCollections.set(container, collection); }
        return collection;
    }
    function clearStatusList(container) {
        if (!container) return;
        const collection = statusCollections.get(container);
        if (collection) collection.clear();
        else { window.ActionImages?.destroyWithin(container); container.replaceChildren(); }
    }

    async function renderFactionStatusList(container, factionId) {
        const requestId = ++state.requestId;
        const { enabled, favors } = await loadFavors({ includeLocked: true });
        if (requestId !== state.requestId || !container.isConnected) return;
        clearStatusList(container);
        if (!enabled) {
            container.append(element('p', 'help-text', 'Faction favors are disabled in the configuration.'));
            return;
        }
        const rows = favors.filter(row => providerKind(row) === 'faction' && (row.faction?.id || row.providerId) === factionId);
        if (!rows.length) {
            container.append(element('p', 'faction-favor-empty', 'This faction has no favors yet.'));
            return;
        }
        getStatusCollection(container).render({ items: rows, renderItem: row => buildFavorCard(row, {
            showFaction: false, onSelect: row.status === 'available' ? selected => openMenu({ select: selected.favor.id }) : null
        }) });
    }

    // ----- Chat favor menu -----

    const dom = {};

    function cacheDom() {
        dom.button = document.getElementById('favorMenuButton');
        dom.buttonRow = document.getElementById('chatPlayerFavorActions');
        dom.buttonLabel = document.getElementById('favorMenuButtonLabel');
        dom.modal = document.getElementById('favorMenuModal');
        dom.close = document.getElementById('favorMenuCloseBtn');
        dom.list = document.getElementById('favorMenuList');
        dom.empty = document.getElementById('favorMenuEmpty');
        dom.form = document.getElementById('favorUseForm');
        dom.title = document.getElementById('favorUseTitle');
        dom.description = document.getElementById('favorUseDescription');
        dom.targetGroup = document.getElementById('favorUseTargetGroup');
        dom.targetLabel = document.getElementById('favorUseTargetLabel');
        dom.target = document.getElementById('favorUseTarget');
        dom.destinationGroup = document.getElementById('favorUseDestinationGroup');
        dom.destination = document.getElementById('favorUseDestination');
        dom.cancel = document.getElementById('favorUseCancelBtn');
        dom.submit = document.getElementById('favorUseSubmitBtn');
        dom.itemGroup = document.getElementById('favorUseItemGroup');
        dom.itemRoot = document.getElementById('favorUseItem');
        dom.itemDetails = document.getElementById('favorUseItemDetails');
        return Boolean(dom.modal && dom.list && dom.form);
    }

    function setModalVisible(visible) {
        window.AIRPG_MODAL_STACK.setVisible(dom.modal, visible);
        dom.modal.classList.toggle('is-open', visible);
        window.AIRPG_MODAL_STACK.sync();
        if (!visible) { state.selectionGeneration += 1; state.itemPicker?.destroy(); state.itemPicker = null; dom.button?.focus(); }
    }

    function renderMenuList() {
        state.selectionGeneration += 1; state.itemPicker?.destroy(); state.itemPicker = null;
        clearStatusList(dom.list);
        dom.list.hidden = false;
        dom.form.hidden = true;
        dom.empty.hidden = state.favors.length > 0;
        getStatusCollection(dom.list).render({ items: state.favors, renderItem: row => buildFavorCard(row, { onSelect: selectFavor }) });
    }

    async function selectFavor(row) {
        const generation = ++state.selectionGeneration;
        state.itemPicker?.destroy(); state.itemPicker = null;
        state.selected = row;
        dom.submit.disabled = false;
        const refill = row.favor.effect?.type === 'refill-item';
        dom.itemGroup.hidden = !refill;
        dom.title.textContent = `${row.favor.name} — ${providerName(row)}`;
        dom.description.textContent = row.favor.description;
        if (row.favor.effect?.type === 'heal') {
            const beneficiary = window.currentPlayerData;
            dom.description.append(document.createTextNode(` Beneficiary: ${beneficiary?.name || 'current player'}${beneficiary?.id ? ` · ${beneficiary.id}` : ''}${beneficiary?.health !== undefined ? ` · ${beneficiary.health} / ${beneficiary.maxHealth} health` : ''}. Healing applies to this living beneficiary only.`));
        }
        dom.target.value = '';
        dom.targetGroup.hidden = !row.favor.requiresTarget || refill;
        dom.target.required = Boolean(row.favor.requiresTarget && !refill);
        dom.target.placeholder = row.favor.targetPrompt || '';
        dom.targetLabel.textContent = row.favor.targetPrompt || 'Target';
        dom.destinationGroup.hidden = true;
        dom.destination.replaceChildren();
        dom.destination.required = false;
        if (refill) {
            dom.submit.disabled = true;
            dom.itemDetails.textContent = 'Loading owned charged items…';
            dom.list.hidden = true; dom.form.hidden = false; dom.empty.hidden = true;
            const data = await fetchJson(`/api/favors/${encodeURIComponent(providerKind(row))}/${encodeURIComponent(row.providerId || row.faction?.id)}/${encodeURIComponent(row.favor.id)}/targets`);
            if (generation !== state.selectionGeneration) return;
            const targets = data.targets;
            if (!Array.isArray(targets)) throw new Error('Favor target response must contain an owned charged-item list.');
            const labels = new Map(targets.filter(item => item.eligible !== false).map(item => {
                const pool = item.chargePool;
                const label = `${item.name} · ${item.itemId} · ${pool.amount} / ${pool.capacity} ${pool.unit}${pool.costPerUse !== undefined ? ` · ${pool.costPerUse} per use · ${item.availableUses} uses` : ''}${item.moduleInstalledOnItemId ? ` · installed on ${item.moduleInstalledOnItemId}` : ''}`;
                return [label, item];
            }));
            state.itemPicker = new window.AIRPG_WIDGETS.SearchableSelect(dom.itemRoot, { options: [...labels.keys()], emptyLabel: 'Choose an owned item…', onChange: label => {
                const item = labels.get(label); state.selectedItem = item || null; dom.submit.disabled = !item;
                dom.itemDetails.textContent = item ? `${row.favor.effect.params.mode === 'full' ? `Refill to ${item.chargePool.capacity}` : `Add ${row.favor.effect.params.amount}`} ${item.chargePool.unit}. This does not increase capacity.` : 'Choose the exact owned item to refill.';
            }});
            state.selectedItem = null;
            dom.itemDetails.textContent = labels.size ? 'Choose the exact owned item to refill.' : 'No eligible owned charged items.';
        }
        if (row.favor.effect?.type === 'fast-travel') {
            const data = await fetchJson(`/api/factions/${encodeURIComponent(row.faction.id)}/favors/${encodeURIComponent(row.favor.id)}/fast-travel-targets`);
            if (generation !== state.selectionGeneration) return;
            const targets = Array.isArray(data.targets) ? data.targets : [];
            if (!targets.length) {
                throw new Error(`${row.faction.name} controls no visited location you could travel to.`);
            }
            for (const target of targets) {
                const option = element('option', '', target.regionName ? `${target.name} (${target.regionName})` : target.name);
                option.value = target.id;
                option.dataset.name = target.name;
                option.dataset.regionName = target.regionName || '';
                dom.destination.append(option);
            }
            dom.destinationGroup.hidden = false;
            dom.destination.required = true;
        }
        dom.list.hidden = true;
        dom.empty.hidden = true;
        dom.form.hidden = false;
        if (generation !== state.selectionGeneration) return;
        (refill ? dom.itemRoot.querySelector('input') : row.favor.requiresTarget ? dom.target : dom.submit)?.focus();
    }

    function buildActionText(row, target) {
        const base = `I call in a favor from ${providerName(row)}: ${row.favor.name}.`;
        return target ? `${base} ${target}` : base;
    }

    async function submitFavor(event) {
        event.preventDefault();
        const row = state.selected;
        if (!row || state.pending || !dom.form.reportValidity()) return;
        const target = row.favor.effect?.type === 'refill-item' ? '' : dom.target.value.trim();
        if (row.favor.requiresTarget && row.favor.effect?.type !== 'refill-item' && !target) {
            dom.target.focus();
            return;
        }
        const favorActivation = { favorId: row.favor.id, providerKind: providerKind(row), providerId: row.providerId || row.faction?.id };
        if (row.favor.effect?.type === 'refill-item') {
            if (!state.selectedItem) throw new Error('Choose the exact owned charged item.');
            favorActivation.itemId = state.selectedItem.itemId;
        } else if (target) favorActivation.target = target;
        const actionText = buildActionText(row, target);
        state.pending = true;
        dom.submit.disabled = true;
        try {
            setModalVisible(false);
            if (row.favor.effect?.type === 'fast-travel') {
                const option = dom.destination.selectedOptions[0];
                if (!option) throw new Error('Choose a destination.');
                favorActivation.fastTravelLocationId = option.value;
                if (typeof window.performFavorFastTravel !== 'function') {
                    throw new Error('Map travel is unavailable; cannot use a fast-travel favor.');
                }
                await window.performFavorFastTravel({
                    destinationId: option.value,
                    destinationName: option.dataset.name,
                    destinationRegionName: option.dataset.regionName || null,
                    actionText,
                    favorActivation
                });
            } else {
                if (typeof window.activateTab === 'function') window.activateTab('adventure');
                await window.AIRPG_CHAT.dispatchAutomatedMessage(actionText, { favorActivation });
            }
        } catch (error) {
            reportError(error);
        } finally {
            state.pending = false;
            dom.submit.disabled = false;
            refresh();
        }
    }

    async function openMenu({ select = null } = {}) {
        if (!cacheDom()) return;
        try {
            const { favors } = await loadFavors();
            state.favors = favors;
            renderMenuList();
            setModalVisible(true);
            const preselected = select ? favors.find(row => row.favor.id === select && row.status === 'available') : null;
            if (preselected) {
                await selectFavor(preselected);
            } else {
                dom.close?.focus();
            }
        } catch (error) {
            reportError(error);
        }
    }

    async function refresh() {
        if (!cacheDom() || !dom.button) return;
        try {
            const { enabled, favors } = await loadFavors();
            state.enabled = enabled;
            state.favors = favors;
            const visible = enabled && favors.length > 0;
            if (dom.buttonRow) dom.buttonRow.hidden = !visible;
            const available = favors.filter(row => row.status === 'available').length;
            const label = available ? `Favors (${available})` : 'Favors';
            if (dom.buttonLabel) dom.buttonLabel.textContent = label;
            dom.button.setAttribute('aria-label', available ? `Favors, ${available} available` : 'Favors');
        } catch (error) {
            // No game loaded yet: the endpoint returns 404 until a player exists.
            if (dom.buttonRow) dom.buttonRow.hidden = true;
            if (!/No current player/.test(error.message)) reportError(error);
        }
    }

    function init() {
        if (!cacheDom()) return;
        window.AIRPG_MODAL_STACK.register(dom.modal);
        dom.button?.addEventListener('click', () => openMenu());
        dom.close?.addEventListener('click', () => setModalVisible(false));
        dom.cancel?.addEventListener('click', () => renderMenuList());
        dom.form.addEventListener('submit', submitFavor);
        window.AIRPG_MODAL_STACK.configure(dom.modal, {
            onDismiss: () => setModalVisible(false),
            escape: 'dismiss',
            dismissOnBackdrop: true,
            trapFocus: true
        });
        window.addEventListener('pagehide', event => {
            if (event.persisted) return;
            state.selectionGeneration += 1; state.itemPicker?.destroy(); state.itemPicker = null;
            statusCollections.get(dom.list)?.destroy(); statusCollections.delete(dom.list);
            window.AIRPG_MODAL_STACK.unregister(dom.modal);
        });
        refresh();
    }

    const individualProfiles = new WeakMap();
    function renderIndividualProfile(root, providerId) {
        individualProfiles.get(root)?.destroy();
        root.replaceChildren();
        const lifetime = new AbortController();
        const { details, summary } = window.AIRPG_WIDGETS.createDisclosure({ document, summaryText: 'Individual favors', className: 'npc-view-favors' });
        const list = element('div', 'faction-favor-list');
        const status = element('p', 'help-text', 'Loading favors…'); status.setAttribute('role', 'status');
        const edit = element('button', 'btn btn-secondary btn-sm', 'Edit favor definitions'); edit.type = 'button'; edit.disabled = true;
        const rows = element('div', 'faction-favor-edit-list'); rows.hidden = true;
        const add = element('button', 'btn btn-secondary btn-sm', 'Add repeatable service'); add.type = 'button'; add.hidden = true;
        const save = element('button', 'btn btn-primary btn-sm', 'Save favor definitions'); save.type = 'button'; save.hidden = true;
        const cancel = element('button', 'btn btn-secondary btn-sm', 'Cancel'); cancel.type = 'button'; cancel.hidden = true;
        details.append(list, status, edit, rows, add, save, cancel); root.append(details);
        let favors = [], editing = false;
        const collection = new window.AIRPG_WIDGETS.CollectionView(list);
        const render = () => collection.render({ items: favors, renderItem: favor => {
            const entry = element('div', 'favor-card');
            entry.append(element('strong', 'favor-card__name', favor.name), element('p', 'favor-card__summary', favor.shortDescription), element('p', 'help-text', `${favor.cooldownMinutes} minute cooldown · ${favor.presence} · ${favor.effect?.type || 'Narrated service'}`));
            const regenerate = element('button', 'btn btn-secondary btn-sm', 'Regenerate favor…'); regenerate.type = 'button';
            regenerate.addEventListener('click', async () => {
                if (!window.confirm(`Replace "${favor.name}" with a newly generated repeatable service? Its identity and cooldown remain.`)) return;
                regenerate.disabled = true;
                try { await fetchJson(`/api/favors/individual/${encodeURIComponent(providerId)}/${encodeURIComponent(favor.id)}/regenerate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); await load(); await refresh(); }
                catch (error) { if (!lifetime.signal.aborted) reportError(error); }
                finally { if (!lifetime.signal.aborted) regenerate.disabled = false; }
            }, { signal: lifetime.signal });
            entry.append(regenerate); return entry;
        }});
        async function load() {
            const data = await fetchJson(`/api/favors/individual/${encodeURIComponent(providerId)}`);
            if (lifetime.signal.aborted) return;
            if (!Array.isArray(data.favors)) throw new Error('Individual favor definitions must be a list.');
            favors = data.favors; render(); edit.disabled = false; status.textContent = favors.length ? '' : 'No individual favors defined.';
        }
        function setEditing(value) {
            editing = value; rows.hidden = !value; add.hidden = !value; save.hidden = !value; cancel.hidden = !value; list.hidden = value; edit.hidden = value;
            window.FactionEditor.clearFavorRows(rows);
            if (value) for (const favor of favors) window.FactionEditor.appendFavorRow(rows, favor, { providerKind: 'individual' });
        }
        edit.addEventListener('click', () => setEditing(true), { signal: lifetime.signal });
        cancel.addEventListener('click', () => setEditing(false), { signal: lifetime.signal });
        add.addEventListener('click', () => window.FactionEditor.appendFavorRow(rows, {}, { providerKind: 'individual' }), { signal: lifetime.signal });
        save.addEventListener('click', async () => {
            save.disabled = true;
            try {
                await fetchJson(`/api/favors/individual/${encodeURIComponent(providerId)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ favors: window.FactionEditor.collectFavorsFrom(rows) }) });
                if (lifetime.signal.aborted) return;
                setEditing(false); await load(); await refresh();
            } catch (error) { if (!lifetime.signal.aborted) reportError(error); }
            finally { if (!lifetime.signal.aborted) save.disabled = false; }
        }, { signal: lifetime.signal });
        load().catch(error => { if (!lifetime.signal.aborted) { status.textContent = error.message; reportError(error); } });
        const controller = { destroy() { lifetime.abort(); collection.destroy(); clearStatusList(list); window.AIRPG_WIDGETS.ReaderRows.destroyWithin(rows); } };
        individualProfiles.set(root, controller); return controller;
    }

    window.AIRPG_FACTION_FAVORS = {
        refresh,
        openMenu,
        renderFactionStatusList,
        clearStatusList,
        renderIndividualProfile
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
