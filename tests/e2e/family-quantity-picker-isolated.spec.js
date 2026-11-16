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
