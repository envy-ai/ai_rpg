const { test, expect } = require('@playwright/test');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');

test('successful load warning is shown once across reload and a later load gets its own dialog', async ({ page }) => {
    let receipt = { loadWarningsId: 'load-first', loadWarnings: [{ message: 'Ada (char_57): saved Health 40 exceeded saved maximum 20; restored Health is 38.' }] };
    await page.route('http://health-load.test/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/pending-load') return route.fulfill({ json: { success: true, pendingLoad: null, ...receipt } });
        if (url.pathname === '/js/widgets/overlays.js' || url.pathname === '/js/page-feedback.js' || url.pathname === '/js/pending-load.js') {
            return route.fulfill({ path: path.join(root, 'public', url.pathname), contentType: 'text/javascript' });
        }
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><script defer src="/js/widgets/overlays.js"></script><script defer src="/js/page-feedback.js"></script><script defer src="/js/pending-load.js"></script></head><body><form id="chatForm"></form></body></html>' });
    });
    await page.goto('http://health-load.test/');
    const dialog = page.locator('dialog.page-feedback-dialog[open]');
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('h2')).toHaveText('Save loaded with warnings');
    await expect(dialog).toContainText('Ada (char_57): saved Health 40 exceeded saved maximum 20');
    await page.reload();
    await expect(dialog).toHaveCount(0);
    receipt = { loadWarningsId: 'load-second', loadWarnings: [{ message: 'Bex: saved Health -3 was below zero.' }] };
    await page.reload();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Bex: saved Health -3 was below zero.');
});
