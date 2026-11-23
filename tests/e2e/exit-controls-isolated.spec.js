const { test, expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const ROOT = path.resolve(__dirname, '../..');
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || `http://127.0.0.1:${process.env.PLAYWRIGHT_PORT || 4173}`;

test('exit controls receive pointer and keyboard input without triggering travel', async ({ page }) => {
    const requests = [];
    const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(ROOT, 'views')), { autoescape: true });
    await page.route('**/*', async route => {
        const request = route.request(), url = new URL(request.url()), pathname = decodeURIComponent(url.pathname);
        if (url.origin !== new URL(BASE_URL).origin) return route.abort();
        if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: env.render('index.njk', { title: 'Exit fixture', currentPage: 'chat', characterPortraitWidth: 3, characterPortraitHeight: 4, clientMessageHistory: { maxMessages: 100, pruneTo: 80 }, currentSetting: {}, gameLoaded: true, availableSkills: [], thingImageBadges: [], thingContextActions: [], thingEditFields: [], playerEditFields: [], rarityDefinitions: [], needBarDefinitions: [], pointPoolFormulas: {} }) });
        if (pathname.startsWith('/api/')) {
            requests.push({ method: request.method(), pathname });
            return route.fulfill({ json: pathname === '/api/chat/history' ? { success: true, history: [] } : { success: true } });
        }
        const root = pathname.startsWith('/assets/') ? path.join(ROOT, 'assets') : path.join(ROOT, 'public');
        const relative = pathname.startsWith('/assets/') ? pathname.slice('/assets'.length) : pathname;
        const file = path.resolve(root, `.${relative}`);
        if (!file.startsWith(`${root}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return route.fulfill({ status: 404 });
        return route.fulfill({ contentType: ({ '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' })[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
    });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.updateLocationDisplay === 'function' && window.AIRPG_CHAT);
    await page.evaluate(async () => {
        window.currentPlayerData = { id: 'fixture-player', name: 'Tester' };
        window.currentNpcData = [];
        window.__travelCalls = [];
        window.AIRPG_CHAT.dispatchAutomatedMessage = async (...args) => { window.__travelCalls.push(args); return {}; };
        await window.updateLocationDisplay({ id: 'fixture-origin', name: 'Fixture room', description: 'A room.', regionName: 'Fixture', exits: { north: { id: 'fixture-exit', destination: 'fixture-destination', destinationName: 'North Hall', destinationVisited: true, travelTimeMinutes: 5 } }, npcs: [], things: [], thingIds: [] });
    });
    const row = page.locator('#locationExitsList .exit-item');
    const edit = row.getByRole('button', { name: 'Edit exit: North Hall' });
    const remove = row.getByRole('button', { name: 'Delete exit: North Hall' });
    const modal = page.locator('#newExitModal');
    await row.hover();
    const oldStyle = await page.addStyleTag({ content: '.exit-item:hover .exit-edit-button, .exit-item:hover .exit-delete-button { pointer-events: none !important; }' });
    const oldHit = await edit.evaluate(element => {
        const box = element.getBoundingClientRect();
        return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
    });
    expect(oldHit).toBe(false);
    await oldStyle.evaluate(element => element.remove());
    await edit.click();
    await expect(modal).toBeVisible();
    await expect(page.locator('#newExitModalTitle')).toHaveText('Edit Exit');
    await page.locator('#newExitCloseBtn').click();
    page.once('dialog', dialog => dialog.dismiss());
    await row.hover();
    await remove.click();
    expect(requests.filter(r => r.method === 'DELETE')).toEqual([]);
    expect(await page.evaluate(() => window.__travelCalls.length)).toBe(0);
    expect(requests.filter(r => r.method === 'POST' && /\/api\/(chat|player\/move)/.test(r.pathname))).toEqual([]);
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    await expect.poll(() => requests.filter(r => r.method === 'DELETE')).toEqual([{ method: 'DELETE', pathname: '/api/locations/fixture-origin/exits/fixture-exit' }]);
    expect(await page.evaluate(() => window.__travelCalls.length)).toBe(0);
    expect(requests.filter(r => r.method === 'POST' && /\/api\/(chat|player\/move)/.test(r.pathname))).toEqual([]);
    await row.locator('.exit-button').focus();
    await page.keyboard.press('Tab');
    await expect(edit).toBeFocused();
    await expect(edit).toHaveCSS('opacity', '1');
    await page.keyboard.press('Enter');
    await expect(modal).toBeVisible();
    await page.locator('#newExitCloseBtn').click();
    await edit.focus();
    await page.keyboard.press('Tab');
    await expect(remove).toBeFocused();
    page.once('dialog', dialog => dialog.dismiss());
    await page.keyboard.press('Space');
    expect(requests.filter(r => r.method === 'DELETE')).toHaveLength(1);
    expect(await page.evaluate(() => window.__travelCalls.length)).toBe(0);
    await row.locator('.exit-button').click();
    await expect.poll(() => page.evaluate(() => window.__travelCalls.length)).toBe(1);
});
