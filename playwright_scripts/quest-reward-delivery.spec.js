const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { test, expect } = require('@playwright/test');
const root = path.resolve(__dirname, '..');
const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(root, 'views')), { autoescape: true });

test('large-item delivery requires explicit destination and decline confirmation', async ({ page }) => {
    let delivery = { id: 'delivery-1', status: 'pending', revision: 0, runtimeGeneration: 0, reward: { name: 'Forge', description: 'A portable promise.', rarity: 'common', level: 2, capabilities: ['isCraftingStation'] } };
    let row = { id: 'row-1', role: 'system', type: 'quest-large-item-delivery', timestamp: '2026-01-01T00:00:00Z', delivery };
    const decisions = [];
    let releaseNorth;
    const northPending = new Promise(resolve => { releaseNorth = resolve; });
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://127.0.0.1:4173') return route.abort();
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: env.render('index.njk', { title: 'Reward fixture', currentPage: 'chat', characterPortraitWidth: 3, characterPortraitHeight: 4, clientMessageHistory: { maxMessages: 100, pruneTo: 80 }, currentSetting: {}, gameLoaded: true, availableSkills: [], thingImageBadges: [], thingContextActions: [], thingEditFields: [], playerEditFields: [], rarityDefinitions: [], needBarDefinitions: [], pointPoolFormulas: {} }) });
        if (url.pathname.endsWith('/regions')) return route.fulfill({ json: { success: true, regions: [{ id: 'r1', name: 'North' }, { id: 'r2', name: 'South' }] } });
        if (url.pathname.endsWith('/locations')) { const regionId = url.searchParams.get('regionId'); if (regionId === 'r1') await northPending; return route.fulfill({ json: { success: true, optionsToken: 'token-' + regionId, locations: [{ id: regionId === 'r1' ? 'l1' : 'l2', name: regionId === 'r1' ? 'Workshop' : 'South hall' }] } }); }
        if (url.pathname.endsWith('/decide')) { const command = route.request().postDataJSON(); decisions.push(command); delivery = { ...delivery, status: command.decision, revision: 1, result: { display: { summary: 'Forge permanently declined.' } } }; row = { ...row, delivery }; return route.fulfill({ json: { success: true, delivery } }); }
        if (url.pathname === '/api/quests/large-item-deliveries') return route.fulfill({ json: { success: true, deliveries: delivery.status === 'pending' ? [delivery] : [] } });
        if (url.pathname === '/api/chat/history') return route.fulfill({ json: { success: true, history: [row] } });
        if (url.pathname === '/api/player/ability-selection') return route.fulfill({ json: { success: true, abilitySelection: { pending: false } } });
        if (url.pathname === '/api/player/party') return route.fulfill({ json: { success: true, members: [] } });
        if (url.pathname === '/api/players') return route.fulfill({ json: { success: true, players: [] } });
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { success: true, attributes: {}, history: [], player: { quests: [], completedQuests: [] }, routeKnowledge: [] } });
        const assetRoot = path.join(root, url.pathname.startsWith('/assets/') ? 'assets' : 'public');
        const relative = url.pathname.startsWith('/assets/') ? url.pathname.slice('/assets'.length) : url.pathname;
        const file = path.resolve(assetRoot, `.${relative}`);
        if (file.startsWith(`${assetRoot}${path.sep}`) && fs.existsSync(file) && fs.statSync(file).isFile()) { const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }; return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) }); }
        return route.fulfill({ status: 404, body: '' });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AIRPG_CHAT));
    await page.evaluate(value => { window.AIRPG_CHAT.checkLocationUpdate = async () => {}; window.AIRPG_CHAT.updateServerHistory([value]); }, row);
    await page.getByRole('tab', { name: 'Chat', exact: true }).click();
    const card = page.locator('[data-delivery-id="delivery-1"]');
    await expect(card).toContainText('Forge');
    await expect(card).toContainText('Crafting station');
    await expect(card).not.toContainText('isCraftingStation');
    const region = card.getByLabel('Region', { exact: true }); const location = card.getByLabel('Location', { exact: true });
    const deliver = card.getByRole('button', { name: 'Deliver large item' });
    const search = card.getByLabel('Search Region options');
    await expect(search).toBeVisible(); await expect(region).toBeVisible(); await expect(deliver).toBeDisabled();
    await search.focus(); await page.keyboard.type('North'); await expect(region.locator('option[value="North · r1"]')).toHaveCount(1);
    await region.selectOption('North · r1');
    await search.fill(''); await region.selectOption('South · r2');
    await expect(location.locator('option[value="South hall · l2"]')).toHaveCount(1);
    releaseNorth();
    await location.selectOption('South hall · l2'); await expect(deliver).toBeEnabled();
    await page.evaluate(value => window.AIRPG_CHAT.updateServerHistory([value]), row);
    await expect(card.getByLabel('Region', { exact: true })).toHaveValue('South · r2');
    await expect(card.getByLabel('Location', { exact: true })).toHaveValue('South hall · l2');
    await expect(card.getByRole('button', { name: 'Deliver large item' })).toBeEnabled();
    await expect(card.locator('option[value="Workshop · l1"]')).toHaveCount(0);
    await card.scrollIntoViewIfNeeded(); await card.screenshot({ path: path.join(root, 'tmp/reward-delivery-pending-mobile.png') });
    await card.getByRole('button', { name: 'Decline large item…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Decline Forge?' }); await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); expect(decisions).toHaveLength(0);
    await card.getByRole('button', { name: 'Decline large item…' }).click();
    await page.getByRole('dialog', { name: 'Decline Forge?' }).getByRole('button', { name: 'Decline large item' }).click();
    await expect(page.locator('[data-delivery-id="delivery-1"]')).toContainText('Forge permanently declined.');
    await expect(page.getByRole('dialog', { name: 'Operation stopped' })).toHaveCount(0);
    expect(decisions).toHaveLength(1); expect(decisions[0]).toMatchObject({ decision: 'declined', revision: 0, runtimeGeneration: 0 });
    await page.screenshot({ path: path.join(root, 'tmp/reward-delivery-browser.png'), fullPage: true });
});
