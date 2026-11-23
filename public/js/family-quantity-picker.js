(function () {
    'use strict';
    const element = (tag, className, text) => {
        const result = document.createElement(tag);
        if (className) result.className = className;
        if (text !== undefined) result.textContent = text;
        return result;
    };
    const normalize = value => String(value || '').trim().normalize('NFC').toLowerCase();
    let active = null;
    function available(thing) {
        const count = thing.count === undefined || thing.count === 0 ? 1 : thing.count;
        if (!Number.isSafeInteger(count) || count <= 0) throw new Error(`items.${thing.id}.count: Available quantity must be a positive safe integer. Refresh or repair this item before selecting it.`);
        return count;
    }
    function rowsFor(items, definitions) {
        if (!Array.isArray(items) || !items.length) throw new Error('No eligible items remain in this family. Refresh the inventory and select again.');
        if (!Array.isArray(definitions) || !definitions.length) throw new Error('rarityDefinitions: The configured rarity order is required. Reload the native item definitions before selecting.');
        const ranks = new Map();
        definitions.forEach((definition, index) => { const ranked = { ...definition, index }; ranks.set(normalize(definition.key), ranked); if (definition.label) ranks.set(normalize(definition.label), ranked); });
        const rows = new Map();
        for (const thing of items) {
            const rarity = ranks.get(normalize(thing.rarity));
            const ranked = rarity && Number.isSafeInteger(thing.level);
            if (!ranked && items.length !== 1) throw new Error(`items.${thing.id}.rarity/level: This family contains an unranked legacy item. Select that individual item or review its rarity and absolute level first.`);
            const key = ranked ? `${rarity.index}:${thing.level}` : 'exact-item';
            if (!rows.has(key)) rows.set(key, { key, rarity: rarity?.key, label: rarity?.label || thing.rarity || 'Unspecified', color: rarity?.color, level: thing.level, rank: rarity?.index ?? 0, items: [], maximum: 0, exact: !ranked });
            const row = rows.get(key);
            row.items.push({ ...thing, count: available(thing) });
            row.maximum += available(thing);
            if (!Number.isSafeInteger(row.maximum)) throw new Error('Family quantity exceeds safe integer precision. Repair item counts before selecting.');
        }
        for (const row of rows.values()) row.items.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        return [...rows.values()].sort((a, b) => a.rank - b.rank || a.level - b.level);
    }
    function request({ items, rarityDefinitions, title = 'Choose Quantities', name, initialMembers = null, owner = null, validate = () => {}, renderIcon = null }) {
        if (active) throw new Error('Finish or cancel the current quantity selection first.');
        const rows = rowsFor(items, rarityDefinitions);
        const stack = window.AIRPG_MODAL_STACK;
        if (!stack || !window.ItemSelectionService) throw new Error('The native family quantity selection services are unavailable. Reload the page after starting the updated server.');
        function allocate(quantities) {
            return rows.flatMap((row, index) => {
                const quantity = quantities[index]; if (!quantity) return [];
                const allocations = window.ItemSelectionService.resolve({ items: row.items, thingIds: row.items.map(thing => thing.id), ...(row.exact ? {} : { rarity: row.rarity, level: row.level }), quantity, rarityDefinitions });
                return allocations.map(allocation => ({ thing: items.find(thing => thing.id === allocation.thingId), quantity: allocation.count }));
            });
        }
        if (rows.length === 1 && rows[0].maximum === 1) {
            validate();
            return Promise.resolve(allocate([1]));
        }
        const backdrop = element('div', 'modal-backdrop family-quantity-backdrop');
        const root = element('div', 'modal family-quantity-modal barter-quantity-modal');
        root.hidden = true; backdrop.hidden = true;
        root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-labelledby', 'familyQuantityTitle');
        const dialog = element('div', 'modal__dialog family-quantity-modal__dialog');
        const header = element('header', 'modal__header');
        const heading = element('h2', '', title); heading.id = 'familyQuantityTitle';
        const close = element('button', 'modal__close', '×'); close.type = 'button'; close.setAttribute('aria-label', 'Cancel quantity selection'); header.append(heading, close);
        const form = element('form', 'modal__body family-quantity-modal__body'); form.id = 'familyQuantityForm';
        const instruction = element('p', 'modal__instruction', `Choose how much ${name || items[0].name || 'of this family'} to use from each rarity and level.`);
        instruction.id = 'familyQuantityInstruction'; root.setAttribute('aria-describedby', instruction.id);
        const table = element('table', 'family-quantity-table');
        const head = element('thead'); const labels = element('tr');
        for (const label of ['Rarity', 'Level', 'Amount to use']) { const th = element('th', '', label); th.scope = 'col'; labels.append(th); }
        head.append(labels); table.append(head);
        const body = element('tbody'); table.append(body);
        const total = element('p', 'family-quantity-modal__total'); total.setAttribute('role', 'status'); total.setAttribute('aria-live', 'polite');
        const error = element('p', 'family-quantity-modal__error'); error.setAttribute('role', 'alert'); error.hidden = true;
        const hint = element('p', 'family-quantity-modal__hint', 'Enter applies · Escape cancels · Tab moves between controls');
        form.append(instruction, table, total, error, hint);
        const footer = element('footer', 'modal__footer family-quantity-modal__footer');
        const bulk = element('div', 'family-quantity-modal__bulk'); bulk.setAttribute('role', 'group'); bulk.setAttribute('aria-label', 'Set all quantities');
        const actions = element('div', 'family-quantity-modal__actions');
        function button(label, host, primary = false) { const result = element('button', `btn ${primary ? 'btn-primary' : 'btn-secondary'}`, label); result.type = 'button'; host.append(result); return result; }
        const all = button('All of everything', bulk); const zero = button('Zero everything', bulk);
        const cancel = button('Cancel', actions); const apply = button('Apply', actions, true); apply.type = 'submit'; apply.setAttribute('form', form.id);
        footer.append(bulk, actions); dialog.append(header, form, footer); root.append(dialog); document.body.append(backdrop, root);
        const iconDisposers = [];
        const initial = initialMembers && new Map(initialMembers.map(member => [member.thing.id, member.quantity]));
        const inputs = rows.map((row, index) => {
            const tr = element('tr'); const rarity = element('td');
            const variant = element('div', 'family-quantity-table__variant');
            if (renderIcon) {
                const rendered = renderIcon(row.items[0]);
                if (!rendered?.element) throw new Error('Family quantity icon renderer must return its native element.');
                variant.append(rendered.element); if (rendered.dispose) iconDisposers.push(rendered.dispose);
            }
            const rarityLabel = element('span', '', row.label); if (row.color) rarityLabel.style.color = row.color;
            variant.append(rarityLabel); rarity.append(variant);
            const level = element('td', '', Number.isSafeInteger(row.level) ? String(row.level) : 'Unspecified'); level.append(element('small', 'family-quantity-table__available', `${row.maximum} available`));
            const quantityCell = element('td'); const control = element('div', 'family-quantity-table__quantity');
            const field = element('div', 'form-group'); const label = element('label', '', 'Quantity'); label.htmlFor = `familyQuantity${index}`;
            const input = element('input'); input.type = 'number'; input.id = label.htmlFor; input.min = '0'; input.max = String(row.maximum); input.step = '1'; input.required = true;
            input.value = String(initial ? row.items.reduce((sum, thing) => sum + (initial.get(thing.id) || 0), 0) : index === 0 ? 1 : 0);
            input.setAttribute('aria-label', `${row.label}, level ${row.level ?? 'unspecified'}, quantity; ${row.maximum} available`);
            field.append(label, input); const shortcuts = element('div', 'family-quantity-table__shortcuts'); shortcuts.setAttribute('role', 'group'); shortcuts.setAttribute('aria-label', `${row.label}, level ${row.level ?? 'unspecified'} shortcuts`);
            for (const [label, value] of [['0', 0], ['1', 1], ['max', row.maximum]]) button(label, shortcuts).addEventListener('click', () => { input.value = String(value); update(); });
            input.addEventListener('input', update); control.append(field, shortcuts); quantityCell.append(control); tr.append(rarity, level, quantityCell); body.append(tr); return input;
        });
        function update() {
            const quantities = inputs.map(input => Number(input.value));
            const problems = inputs.map((input, index) => {
                const valid = input.value.trim() !== '' && Number.isSafeInteger(quantities[index]) && quantities[index] >= 0 && quantities[index] <= rows[index].maximum;
                const problem = valid ? '' : `${rows[index].label}, level ${rows[index].level ?? 'unspecified'}, quantity: enter a whole number from 0 through ${rows[index].maximum}.`;
                input.setCustomValidity(problem); input.setAttribute('aria-invalid', String(!valid));
                return problem;
            });
            const valid = !problems.some(Boolean);
            const count = valid ? quantities.reduce((sum, quantity) => sum + quantity, 0) : null;
            total.textContent = !valid ? problems.find(Boolean) : !Number.isSafeInteger(count) ? 'Total quantity exceeds safe integer precision. Reduce the selected quantities.' : `${count} ${count === 1 ? 'unit' : 'units'} selected`;
            apply.disabled = !valid || !Number.isSafeInteger(count) || count === 0;
            error.hidden = true;
        }
        stack.register(root, { backdrop });
        return new Promise(resolve => {
            const record = { owner, cancel: () => finish(null) }; active = record;
            function finish(result) { if (active !== record) return; active = null; stack.setVisible(root, false); stack.restoreFocus(root); stack.unregister(root); for (const dispose of iconDisposers) dispose(); root.remove(); backdrop.remove(); resolve(result); }
            stack.configure(root, { onDismiss: () => finish(null), trapFocus: true, dismissOnBackdrop: true });
            close.addEventListener('click', () => finish(null)); cancel.addEventListener('click', () => finish(null)); backdrop.addEventListener('click', () => stack.requestDismiss(root, { reason: 'backdrop' }));
            all.addEventListener('click', () => { inputs.forEach((input, index) => { input.value = String(rows[index].maximum); }); update(); });
            zero.addEventListener('click', () => { inputs.forEach(input => { input.value = '0'; }); update(); });
            form.addEventListener('submit', event => {
                event.preventDefault();
                try {
                    update(); if (apply.disabled || !form.reportValidity()) return;
                    validate();
                    finish(allocate(inputs.map(input => Number(input.value))));
                } catch (failure) { error.textContent = failure.message; error.hidden = false; window.AIRPG_PAGE_FEEDBACK.showError(failure); }
            });
            stack.rememberFocus(root); stack.setVisible(root, true); update(); inputs[0].focus(); inputs[0].select();
        });
    }
    window.AIRPG_FAMILY_QUANTITY_PICKER = { request, available, cancel(owner) { if (active && (owner === undefined || active.owner === owner)) active.cancel(); }, rowsFor };
    window.addEventListener('airpg:game-state-changed', () => window.AIRPG_FAMILY_QUANTITY_PICKER.cancel());
    window.addEventListener('pagehide', event => { if (!event.persisted) window.AIRPG_FAMILY_QUANTITY_PICKER.cancel(); });
})();
