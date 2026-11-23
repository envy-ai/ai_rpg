'use strict';
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const root = path.resolve(__dirname, '../..');

async function fixture(page) {
    await page.setContent('<button id="origin">Open</button>');
    await page.addStyleTag({ path: path.join(root, 'public/css/main.css') });
    await page.addScriptTag({ path: path.join(root, 'public/js/widgets/modal-stack.js') });
    await page.addScriptTag({ path: path.join(root, 'ItemSelectionService.js') });
    await page.addScriptTag({ path: path.join(root, 'public/js/family-quantity-picker.js') });
    await page.evaluate(() => {
        window.AIRPG_PAGE_FEEDBACK = { showError(error) { window.lastFailure = error.message; } };
        window.items = [
            { id: 'rare', name: 'Ore', rarity: 'rare', level: 2, count: 4 },
            { id: 'z', name: 'Ore', rarity: 'common', level: 2, count: 2 },
            { id: 'high', name: 'Ore', rarity: 'common', level: 8, count: 3 },
            { id: 'a', name: 'Ore', rarity: 'common', level: 2, count: 2 }
        ];
        window.rarityDefinitions = [{ key: 'common', label: 'Common' }, { key: 'rare', label: 'Rare' }];
        window.openPicker = (stale = false) => {
            document.querySelector('#origin').focus();
            window.result = 'pending';
            window.AIRPG_FAMILY_QUANTITY_PICKER.request({ items: window.items, rarityDefinitions: window.rarityDefinitions,
                owner: 'fixture', validate() { if (stale) throw new Error('Selection is stale'); } }).then(result => { window.result = result; });
        };
    });
}

test('orders rarity and level, validates quantities, and allocates exact IDs deterministically', async ({ page }) => {
    await fixture(page);
    await page.evaluate(() => window.openPicker());
    const rows = page.locator('.family-quantity-table tbody tr');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('Common');
    await expect(rows.nth(0)).toContainText('4 available');
    await expect(rows.nth(1)).toContainText('8');
    await expect(rows.nth(2)).toContainText('Rare');
    const inputs = page.locator('.family-quantity-table input');
    await expect(inputs.nth(0)).toHaveValue('1');
    await expect(inputs.nth(1)).toHaveValue('0');
    await expect(inputs.nth(2)).toHaveValue('0');
    const apply = page.getByRole('button', { name: 'Apply' });
    await inputs.nth(0).fill('5');
    await expect(apply).toBeDisabled();
    await inputs.nth(0).fill('-1');
    await expect(apply).toBeDisabled();
    await inputs.nth(0).fill('1.5');
    await expect(apply).toBeDisabled();
    await page.getByRole('button', { name: 'Zero everything' }).click();
    await expect(apply).toBeDisabled();
    await rows.nth(0).getByRole('button', { name: 'max' }).click();
    await rows.nth(2).getByRole('button', { name: '1', exact: true }).click();
    await inputs.nth(0).press('Enter');
    await expect.poll(() => page.evaluate(() => window.result)).not.toBe('pending');
    expect(await page.evaluate(() => window.result.map(({ thing, quantity }) => [thing.id, quantity]))).toEqual([['a', 2], ['z', 2], ['rare', 1]]);
    await expect(page.locator('#origin')).toBeFocused();
});

test('mobile All, Escape, cancellation and stale validation preserve selection ownership', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await fixture(page);
    await page.evaluate(() => window.openPicker());
    await page.getByRole('button', { name: 'All of everything' }).click();
    await expect(page.locator('.family-quantity-modal [role=status]')).toHaveText('11 units selected');
    await page.keyboard.press('Escape');
    await expect.poll(() => page.evaluate(() => window.result)).toBeNull();
    await expect(page.locator('#origin')).toBeFocused();
    await page.evaluate(() => window.openPicker(true));
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.locator('.family-quantity-modal [role=alert]')).toHaveText('Selection is stale');
    expect(await page.evaluate(() => window.result)).toBe('pending');
    await page.evaluate(() => window.AIRPG_FAMILY_QUANTITY_PICKER.cancel('fixture'));
    await expect.poll(() => page.evaluate(() => window.result)).toBeNull();
});

test('a single available unit resolves its original item without opening or changing focus', async ({ page }) => {
    await fixture(page);
    const results = await page.evaluate(async () => {
        const picker = window.AIRPG_FAMILY_QUANTITY_PICKER;
        document.querySelector('#origin').focus();
        const output = [];
        for (const count of [1, 0, undefined]) {
            const item = { id: 'single', name: 'Ore', rarity: 'common', level: 2, marker: { preserved: true } };
            if (count !== undefined) item.count = count;
            const before = JSON.stringify(item);
            let icons = 0, validations = 0;
            const promise = picker.request({ items: [item], rarityDefinitions: window.rarityDefinitions,
                validate() { validations++; }, renderIcon() { icons++; throw new Error('Unexpected icon'); } });
            const isPromise = promise instanceof Promise;
            const allocation = await promise;
            output.push({ isPromise, same: allocation[0].thing === item, quantity: allocation[0].quantity,
                length: allocation.length, unchanged: JSON.stringify(item) === before, icons, validations,
                focused: document.activeElement.id, modalCount: document.querySelectorAll('.family-quantity-modal, .family-quantity-backdrop').length });
        }
        return output;
    });
    expect(results).toEqual(Array(3).fill({ isPromise: true, same: true, quantity: 1, length: 1,
        unchanged: true, icons: 0, validations: 1, focused: 'origin', modalCount: 0 }));
});

test('multiple units require a dialog and an active dialog cannot be bypassed', async ({ page }) => {
    await fixture(page);
    for (const items of [
        [{ id: 'stack', name: 'Ore', rarity: 'common', level: 2, count: 2 }],
        [{ id: 'a', name: 'Ore', rarity: 'common', level: 2, count: 1 }, { id: 'b', name: 'Ore', rarity: 'rare', level: 2, count: 1 }]
    ]) {
        await page.evaluate(items => { window.AIRPG_FAMILY_QUANTITY_PICKER.request({ items, rarityDefinitions: window.rarityDefinitions, owner: 'fixture' }); }, items);
        await expect(page.locator('.family-quantity-modal')).toBeVisible();
        const error = await page.evaluate(() => {
            try { window.AIRPG_FAMILY_QUANTITY_PICKER.request({ items: [{ id: 'one', rarity: 'common', level: 2, count: 1 }], rarityDefinitions: window.rarityDefinitions }); }
            catch (failure) { return failure.message; }
        });
        expect(error).toContain('Finish or cancel');
        await page.evaluate(() => window.AIRPG_FAMILY_QUANTITY_PICKER.cancel('fixture'));
        await expect(page.locator('.family-quantity-modal')).toHaveCount(0);
    }
});

test('single-unit shortcut rejects invalid counts and stale validation', async ({ page }) => {
    await fixture(page);
    const errors = await page.evaluate(() => {
        const picker = window.AIRPG_FAMILY_QUANTITY_PICKER;
        return [-1, 1.5, '1', null, 'stale'].map(count => {
            try {
                picker.request({ items: [{ id: 'single', rarity: 'common', level: 2, count: count === 'stale' ? 1 : count }],
                    rarityDefinitions: window.rarityDefinitions, validate() { if (count === 'stale') throw new Error('Selection is stale'); } });
                return 'unexpected success';
            } catch (failure) { return failure.message; }
        });
    });
    for (const error of errors.slice(0, 4)) expect(error).toContain('items.single.count');
    expect(errors[4]).toBe('Selection is stale');
    await expect(page.locator('.family-quantity-modal')).toHaveCount(0);
});
