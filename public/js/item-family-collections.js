(function () {
    'use strict';
    const MIME = 'application/x-ai-rpg-item-group';
    let bridge = null;
    let active = null;
    let dragged = null;
    const enabled = () => window.itemFamilyCapabilities?.familySchemaVersion === 3;
    const node = (tag, className = '', text) => {
        const element = document.createElement(tag);
        element.className = className;
        if (text !== undefined) element.textContent = String(text);
        return element;
    };
    const report = error => window.AIRPG_PAGE_FEEDBACK.showError(error);
    const sameHolder = (a, b) => a?.type === b?.type && a?.id === b?.id;
    const normalizedName = item => String(item.name || '').trim().normalize('NFC').toLowerCase();
    const count = item => bridge.count(item);
    const holderKey = holder => `${holder.type}:${holder.id}`;
    function group(items, panelKey) {
        if (!enabled()) return items;
        const groups = new Map();
        return items.reduce((result, item) => {
            if (String(item.thingType).toLowerCase() === 'scenery') { result.push(item); return result; }
            const holder = bridge.holder(item, panelKey);
            if (!holder?.id) throw new Error(`Cannot group ${item.name || item.id}: its real holder is missing.`);
            // Barter copies retain their originating holder and native transaction role.
            const role = item.barterSourceSide ? `${item.barterSourceSide}:${Boolean(item.barterIsPendingCopy)}` : '';
            const key = `${holderKey(holder)}|${normalizedName(item)}|${role}`;
            let entry = groups.get(key);
            if (!entry) {
                entry = { itemFamilyGroup: true, key, holder, panelKey, members: [] };
                groups.set(key, entry); result.push(entry);
            }
            entry.members.push(item);
            return result;
        }, []).map(entry => entry.itemFamilyGroup && entry.members.length === 1 ? entry.members[0] : entry);
    }
    function levelBadge(icon, level) {
        if (!icon || !enabled()) return;
        icon.dataset.imageLevelBadge = level === undefined || level === null || level === '' ? '' : `L.${level}`;
        bridge.renderCount(icon);
    }
    function decorateParent(built, entry) {
        const { card, icon } = built;
        card.classList.add('thing-family-parent');
        card.removeAttribute('data-thing-id');
        card.removeAttribute('data-image-entity-id');
        card.setAttribute('role', 'button');
        card.tabIndex = 0;
        card.setAttribute('aria-expanded', 'false');
        card.setAttribute('aria-label', `${entry.members[0].name}, ${entry.members.reduce((n, item) => n + count(item), 0)} items. Expand variants.`);
        const levels = new Set(entry.members.map(item => item.level));
        icon.dataset.imageGroupCount = String(entry.members.reduce((n, item) => n + count(item), 0));
        const numericLevels = [...levels].filter(Number.isSafeInteger);
        const levelLabel = numericLevels.length === levels.size ? (levels.size === 1 ? numericLevels[0] : `${Math.min(...numericLevels)}-${Math.max(...numericLevels)}`) : null;
        levelBadge(icon, levelLabel);
        const rarities = [...new Set(entry.members.map(item => String(item.rarity || '').toLowerCase()))].sort((a, b) => bridge.rarityRank(a) - bridge.rarityRank(b));
        const bands = rarities.map((rarity, index) => `${bridge.rarityColor(rarity)} ${100 * index / rarities.length}% ${100 * (index + 1) / rarities.length}%`);
        icon.classList.add('thing-family-parent__image');
        icon.style.setProperty('--thing-family-rarity-bands', `linear-gradient(to bottom, ${bands.join(',')})`);
        card.querySelector('.thing-table-row__level')?.replaceChildren(document.createTextNode(levels.size === 1 ? String(entry.members[0].level) : (levelLabel ?? '—')));
        card.querySelector('.thing-table-row__value')?.replaceChildren(document.createTextNode('—'));
        card.querySelector('.thing-table-row__equipment-label')?.replaceChildren();
        return built;
    }
    function buildParent(entry, options) {
        const art = entry.members.reduce((highest, item) => bridge.rarityRank(item.rarity) > bridge.rarityRank(highest.rarity) ? item : highest);
        return decorateParent(bridge.buildParent(art, options), entry);
    }
    function tooltip(entry) {
        const root = node('div', 'tooltip-thing is-item');
        for (const item of entry.members) {
            const line = node('div', 'thing-family-summary__line');
            const name = node('span', '', item.name);
            name.style.color = bridge.rarityColor(item.rarity);
            line.append(name, document.createTextNode(` (L.${item.level}) x${count(item)}`));
            root.append(line);
        }
        root.append(node('small', 'thing-family-summary__hint', 'Click to expand'));
        return root.outerHTML;
    }
    function portalTarget(trigger) {
        return trigger.closest('dialog:modal') || window.AIRPG_MODAL_STACK?.top || document.body;
    }
    function prepareDrag(entry) {
        const snapshot = { ...entry, holder: { ...entry.holder }, members: entry.members.map(item => ({ ...item, count: count(item) })) };
        // Crafting consumes the exact family snapshot without starting a transfer preview.
        snapshot.freshness = null;
        return snapshot;
    }
    function wireParent(built, entry, toggle, signal, { summary = true } = {}) {
        const { card } = built;
        card.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); toggle(); }, { signal });
        card.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); toggle(); }
            if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); toggle(); }
        }, { signal });
        card.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); toggle(); }, { signal });
        card.draggable = true;
        card.addEventListener('dragstart', event => {
            if (!event.dataTransfer) return;
            event.stopImmediatePropagation();
            dragged = prepareDrag(entry);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData(MIME, entry.key);
            window.floatingTooltipController?.hide();
        }, { signal });
        card.addEventListener('dragend', () => { dragged = null; }, { signal });
        bridge.wireTouch(card, {
            prepare: () => prepareDrag(entry),
            drop: (target, snapshot) => drop({ target, preventDefault() {}, stopImmediatePropagation() {} }, snapshot).catch(report),
            signal
        });
        if (!summary) return;
        card.addEventListener('mouseenter', event => {
            if (active?.trigger === card) return;
            window.floatingTooltipController?.show(tooltip(entry), event, { allowHTML: true, owner: card });
        }, { signal });
        card.addEventListener('mousemove', event => {
            if (active?.trigger !== card) window.floatingTooltipController?.move(event, { owner: card });
        }, { signal });
        card.addEventListener('mouseleave', () => window.floatingTooltipController?.hide({ owner: card }), { signal });
    }
    function renderEntry(entry, options) {
        if (!entry.itemFamilyGroup) return options.buildNative(entry);
        const built = buildParent(entry, options);
        const lifetime = new AbortController();
        const toggle = () => {
            if (active?.trigger === built.card) { active.popup.close({ restoreFocus: true, reason: 'toggle' }); return; }
            open(entry, built.card, options);
        };
        wireParent(built, entry, toggle, lifetime.signal);
        return {
            element: built.card,
            dispose() {
                if (active?.trigger === built.card) active.popup.close({ reason: 'owner-render' });
                lifetime.abort();
                window.floatingTooltipController?.hide({ owner: built.card });
                built.dispose?.();
            }
        };
    }
    function open(entry, trigger, options) {
        close('switch');
        const root = node('div', 'thing-family-expansion');
        root.setAttribute('role', 'group');
        root.setAttribute('aria-label', `${entry.members[0].name} variants`);
        const lifetime = new AbortController();
        const top = buildParent(entry, options);
        const topHost = node('div', `thing-family-expansion__top thing-collection-view--${options.viewMode} ${options.viewMode === 'grid' || options.viewMode === 'small-grid' ? 'view-grid-mode' : ''} ${options.viewMode === 'small-grid' ? 'view-grid-mode-small' : options.viewMode === 'grid' ? 'view-grid-mode-large' : ''}`);
        if (options.viewMode === 'table') {
            const table = node('table', 'thing-table'); const body = node('tbody', 'thing-table__body');
            body.append(top.card); table.append(body); topHost.append(table);
        } else topHost.append(top.card);
        const children = node('div', `${options.grid.className} thing-family-expansion__children`);
        children.removeAttribute('id');
        root.append(topHost, children);
        const appendActions = () => {
        const actions = bridge.familyActions?.(entry) || [];
        if (actions.length) {
            const actionHost = node('div', 'thing-family-expansion__actions');
            for (const action of actions) {
                const button = node('button', 'btn btn-secondary', action.label); button.type = 'button';
                button.addEventListener('click', event => { event.stopPropagation(); close('family-action'); trigger.focus(); Promise.resolve().then(action.run).catch(report); }, { signal: lifetime.signal });
                actionHost.append(button);
            }
            children.prepend(actionHost);
        }
        };
        const target = portalTarget(trigger);
        target.append(root);
        // Copy native size variables inherited from the original collection.
        const computed = getComputedStyle(options.grid);
        for (const property of ['--thing-grid-size', '--thing-grid-scale', '--thing-icon-size']) root.style.setProperty(property, computed.getPropertyValue(property));
        const childView = new window.AIRPG_WIDGETS.CollectionView(children, {
            disposeContent: element => window.AIRPG_WIDGETS.ImageFrame.destroyWithin(element),
            classNames: { table: 'thing-table', body: 'thing-table__body' }
        });
        childView.render({ items: entry.members, mode: options.viewMode, showHeaders: false, renderItem: item => options.buildNative(item) });
        appendActions();
        const ownerObserver = new MutationObserver(() => {
            if (!trigger.getClientRects().length && active?.trigger === trigger) popup.close({ reason: 'owner-hidden' });
        });
        const record = { trigger, popup: null, root, entry, draggingChild: false };
        const popup = new window.AIRPG_WIDGETS.AnchoredPopup(root, {
            trigger, portalTarget: target, closeOnAction: false, exclusiveGroup: 'item-family-expansion',
            position() {
                const rect = trigger.getBoundingClientRect();
                if (!rect.width || !rect.height || trigger.closest('[hidden], [aria-hidden="true"]')) { popup.close({ reason: 'owner-hidden' }); return; }
                root.style.width = `${rect.width}px`;
                topHost.style.height = `${rect.height}px`;
                top.card.style.width = `${rect.width}px`;
                top.card.style.height = `${rect.height}px`;
                const gap = parseFloat(getComputedStyle(children).rowGap) || 8;
                const desiredWidth = Math.max(rect.width + 22, Math.min(options.grid.clientWidth, rect.width * 3 + gap * 2 + 22));
                const childWidth = Math.min(desiredWidth, innerWidth - 16);
                children.style.width = `${childWidth}px`;
                // The aggregate stays over its exact originating rectangle. Only the
                // child panel shifts horizontally to fit a viewport edge.
                let childLeft = 0;
                if (rect.left + childWidth > innerWidth - 8) childLeft = innerWidth - childWidth - rect.left - 8;
                if (rect.left + childLeft < 8) childLeft = 8 - rect.left;
                children.style.position = 'relative';
                children.style.left = `${childLeft}px`;
                const availableBelow = innerHeight - rect.bottom - 24;
                const topPosition = availableBelow >= 40 ? rect.top : Math.max(8, rect.top - (40 - availableBelow));
                children.style.maxHeight = `${Math.max(40, innerHeight - topPosition - rect.height - 24)}px`;
                root.style.left = `${rect.left}px`; root.style.top = `${topPosition}px`;
            },
            onClose() {
                if (active === record) active = null;
                trigger.classList.remove('thing-family-parent--expanded');
                window.floatingTooltipController?.hide();
                ownerObserver.disconnect();
                lifetime.abort(); childView.destroy();
                window.AIRPG_WIDGETS.ImageFrame.destroyWithin(topHost);
                top.dispose?.(); root.remove(); popup.destroy();
            }
        });
        record.popup = popup; active = record;
        trigger.classList.add('thing-family-parent--expanded');
        wireParent(top, entry, () => popup.close({ restoreFocus: true, reason: 'toggle' }), lifetime.signal, { summary: false });
        children.addEventListener('click', event => {
            if (!record.draggingChild && !event.target.closest('.entity-context-menu-button') && event.target.closest('.thing-collection-entry')) queueMicrotask(() => { if (active === record) popup.close({ reason: 'child-action', restoreFocus: root.contains(document.activeElement) }); });
        }, { capture: true, signal: lifetime.signal });
        const keepChildMenuInside = event => {
            const menu = bridge.contextMenuFor(children);
            popup.outsideBoundary = menu;
            if (event.type !== 'click' || !menu?.contains(event.target)) return;
            const action = event.target.closest('button, a[href], [data-popup-dismiss]');
            if (!menu.contains(action)) return;
            // Run on the action itself, after its native handler. The handler
            // may stop propagation or the menu may already have left its portal.
            action.addEventListener('click', () => {
                if (active === record) popup.close({ reason: 'child-context-action' });
            }, { once: true, signal: lifetime.signal });
        };
        // The child menu has its own portal. Resolve it before document-level
        // outside dismissal runs, including on the pointer-down before a click.
        window.addEventListener('pointerdown', keepChildMenuInside, { capture: true, signal: lifetime.signal });
        window.addEventListener('click', keepChildMenuInside, { capture: true, signal: lifetime.signal });
        children.addEventListener('keydown', event => {
            if ((event.key === 'Enter' || event.key === ' ') && !event.target.closest('button, a, input, select, textarea') && event.target.closest('.thing-collection-entry')) {
                queueMicrotask(() => { if (active === record) popup.close({ reason: 'child-keyboard-action', restoreFocus: root.contains(document.activeElement) }); });
            }
        }, { capture: true, signal: lifetime.signal });
        children.addEventListener('dragstart', () => { record.draggingChild = true; }, { signal: lifetime.signal });
        children.addEventListener('dragend', () => { record.draggingChild = false; }, { signal: lifetime.signal });
        window.floatingTooltipController?.hide();
        popup.open({ initialFocus: top.card });
        if (active !== record) return;
        for (let ancestor = trigger.parentElement; ancestor; ancestor = ancestor.parentElement) {
            ownerObserver.observe(ancestor, { attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'open', 'style', 'class'] });
            if (ancestor === document.body) break;
        }
    }
    function close(reason = 'api') { if (active) active.popup.close({ reason }); }
    async function drop(event, snapshot = dragged) {
        if (!snapshot) return;
        event.preventDefault(); event.stopImmediatePropagation();
        if (await bridge.assignFamilyDrop?.(event.target, snapshot)) { close('crafting-selection'); return; }
        const target = bridge.destination(event.target, snapshot);
        if (!target) throw new Error('This target accepts one item. Expand the group and select a child.');
        if (target.barterSide) { await bridge.stageBarter(snapshot, target.barterSide); close('drop-success'); return; }
        if (sameHolder(snapshot.holder, target)) throw new Error('These items are already in that holder.');
        if (!snapshot.freshness) snapshot.freshness = bridge.freshness(snapshot).then(value => ({ value }), error => ({ error }));
        const freshness = await snapshot.freshness;
        if (freshness.error) throw freshness.error;
        const response = await fetch('/api/things/bulk-transfer', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sourceHolder: snapshot.holder, destinationHolder: target,
                members: snapshot.members.map(item => ({ thingId: item.id, count: count(item) })), ...freshness.value })
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error([result.error || `Group transfer failed (${response.status}).`, result.field, result.fix].filter(Boolean).join(' '));
        close('drop-success');
        await bridge.applyTransfer(result, snapshot);
    }
    const listeners = new AbortController();
    document.addEventListener('dragover', event => {
        if (!dragged) return;
        event.preventDefault(); event.stopImmediatePropagation();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    }, { capture: true, signal: listeners.signal });
    document.addEventListener('drop', event => { if (dragged) drop(event).catch(report); }, { capture: true, signal: listeners.signal });
    window.addEventListener('airpg:game-state-changed', () => { close('game-change'); dragged = null; }, { signal: listeners.signal });
    window.addEventListener('pagehide', event => { if (!event.persisted) { close('dispose'); listeners.abort(); } }, { signal: listeners.signal });
    window.AIRPG_ITEM_FAMILY_COLLECTIONS = {
        enabled, initialize(adapter) { bridge = adapter; }, group, renderEntry, levelBadge, close,
        transferSucceeded() { if (active?.draggingChild) close('drop-success'); },
        holder(item, panelKey) { return bridge.holder(item, panelKey); },
        get active() { return active; }
    };
})();
