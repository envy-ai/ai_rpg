const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { test, expect } = require('@playwright/test');
const root = path.resolve(__dirname, '../..');
const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(root, 'views')), { autoescape: true });

test('offer decisions remain changeable across history refresh until locked', async ({ page }) => {
    let offer = { id: 'offer-row', role: 'system', type: 'quest-offer', confirmationId: 'offer-1',
        status: 'pending', decisionRevisable: true, timestamp: '2026-01-01T00:00:00Z',
        quest: { name: 'A Choice', description: 'Consider the offer.', objectives: [{ description: 'Help' }] } };
    const decisions = [];
    let rejectDecision = false;
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://127.0.0.1:4173') return route.abort();
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: env.render('index.njk', {
            title: 'Quest fixture', currentPage: 'chat', characterPortraitWidth: 3, characterPortraitHeight: 4,
            clientMessageHistory: { maxMessages: 100, pruneTo: 80 }, currentSetting: {}, gameLoaded: true,
            availableSkills: [], thingImageBadges: [], thingContextActions: [], thingEditFields: [], playerEditFields: [],
            rarityDefinitions: [], needBarDefinitions: [], pointPoolFormulas: {}
        }) });
        if (url.pathname === '/api/quests/confirm') {
            const decision = route.request().postDataJSON().decision;
            decisions.push(decision);
            if (rejectDecision) return route.fulfill({ status: 409, json: { success: false, code: 'QUEST_CONFIRMATION_CHANGED', error: 'This quest has changed or progressed.', stack: 'Error: This quest has changed or progressed.\n    at fixture:42' } });
            offer = { ...offer, status: decision === 'accept' ? 'accepted' : 'declined' };
            return route.fulfill({ json: { success: true, accepted: decision === 'accept', confirmationId: offer.confirmationId } });
        }
        if (url.pathname === '/api/chat/history') return route.fulfill({ json: { success: true, history: [offer] } });
        if (url.pathname === '/api/player/ability-selection') return route.fulfill({ json: { success: true, abilitySelection: { pending: false } } });
        if (url.pathname === '/api/players') return route.fulfill({ json: { success: true, players: [] } });
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { success: true, attributes: {}, history: [], player: { quests: [], completedQuests: [] }, routeKnowledge: [] } });
        const assetRoot = path.join(root, url.pathname.startsWith('/assets/') ? 'assets' : 'public');
        const relative = url.pathname.startsWith('/assets/') ? url.pathname.slice('/assets'.length) : url.pathname;
        const file = path.resolve(assetRoot, `.${relative}`);
        if (file.startsWith(`${assetRoot}${path.sep}`) && fs.existsSync(file) && fs.statSync(file).isFile()) {
            const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
            return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
        }
        return route.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AIRPG_CHAT));
    await page.evaluate(row => window.AIRPG_CHAT.updateServerHistory([row]), offer);
    const card = page.locator('.quest-offer');
    await card.evaluate(el => { el.open = true; });
    await card.locator('.quest-offer__accept').click();
    await expect(card.locator('.quest-offer__badge--accepted')).toBeVisible();
    await card.evaluate(el => { el.open = true; });
    await expect(card.locator('.quest-offer__decline')).toBeVisible();
    await card.locator('.quest-offer__decline').click();
    await expect(card.locator('.quest-offer__badge--declined')).toBeVisible();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('.quest-offer__badge--declined')).toBeVisible();
    await card.evaluate(el => { el.open = true; });
    await card.locator('.quest-offer__accept').click();
    await expect(card.locator('.quest-offer__badge--accepted')).toBeVisible();
    expect(decisions).toEqual(['accept', 'decline', 'accept']);
    rejectDecision = true;
    await card.evaluate(el => { el.open = true; });
    await card.locator('.quest-offer__decline').click();
    const error = page.getByRole('dialog', { name: 'Operation stopped' });
    await expect(error).toContainText('changed or progressed');
    await error.getByRole('button', { name: 'Close' }).click();
    rejectDecision = false;
    offer = { ...offer, decisionRevisable: false };
    await page.evaluate(() => window.AIRPG_CHAT.refreshChatHistory({ throwOnError: true }));
    await expect(card.locator('.quest-offer__badge--accepted')).toBeVisible();
    await expect(card.locator('.quest-offer__decision-button')).toHaveCount(0);
});
