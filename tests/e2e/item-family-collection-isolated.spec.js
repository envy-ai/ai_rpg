'use strict';

const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { test, expect } = require('@playwright/test');

const ROOT = path.resolve(__dirname, '../..');
const ORIGIN = 'http://127.0.0.1:4173';
const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(ROOT, 'views')), { autoescape: true });
const rarities = [
    { key: 'common', label: 'Common', prevalence: 100 },
    { key: 'rare', label: 'Rare', prevalence: 10, color: '#2000ff' }
];
const fixtureData = {
    success: true, generation: 1, rarityDefinitions: rarities,
    definitions: [
        { id: 'itemdef_lantern', reusable: false, blueprint: { name: 'Blue Lantern', description: 'A glass lantern <script>unsafe()</script>.', thingType: 'item', rarity: 'rare', level: 7, value: 0, weight: 0, attributeBonuses: [{ attribute: 'strength', bonus: 0 }] } },
        { id: 'itemdef_ingot', reusable: false, blueprint: { name: 'Iron Ingot', description: 'A dull bar.', thingType: 'item', rarity: 'common', level: 2 } }
    ],
    families: [{ id: 'itemfamily_sword', name: 'Iron Sword', minimumRarity: 'common', maximumRarity: 'rare', rarities: ['common', 'rare'], variants: [
        { name: 'Iron Sword', itemOrScenery: 'item', rarity: 'common', description: 'A simple sword.', unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 1 }] },
        { name: 'Iron Sword', itemOrScenery: 'item', rarity: 'rare', description: 'A refined sword.', causeStatusEffectOnTarget: { name: 'Burn', description: 'Burns the target.', duration: 10 }, unscaledAttributeBonuses: [{ attribute: 'strength', bonus: 3 }] }
    ] }]
};

async function installFixture(page, { holdCatalogue = false } = {}) {
    const state = { requests: [], writes: [], external: [], errors: [], catalogue: structuredClone(fixtureData), failure: null };
    if (holdCatalogue) state.gate = new Promise(resolve => { state.release = resolve; });
    page.on('pageerror', error => state.errors.push(error.stack || error.message));
    await page.addInitScript(() => {
        window.WebSocket = class extends EventTarget { constructor() { super(); this.readyState = 1; } send() {} close() {} };
    });
    await page.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== ORIGIN) {
            if (!['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname)) state.external.push(url.href);
            return route.abort();
        }
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: env.render('index.njk', {
            title: 'Catalogue fixture', currentPage: 'chat', characterPortraitWidth: 3, characterPortraitHeight: 4,
            clientMessageHistory: { maxMessages: 100, pruneTo: 80 }, currentSetting: {}, gameLoaded: true,
            availableSkills: [], thingImageBadges: [], thingContextActions: [], thingEditFields: [], playerEditFields: [],
            rarityDefinitions: rarities, needBarDefinitions: [], pointPoolFormulas: {}, itemFamilyCapabilities: { familySchemaVersion: 3, migrationReview: true, aggregateTransfer: true }
        }) });
        if (url.pathname.startsWith('/api/')) {
            state.requests.push(`${request.method()} ${url.pathname}`);
            if (url.pathname === '/api/things/bulk-transfer/preview') {
                state.preview = request.postDataJSON();
                return route.fulfill({ json: { success: true, gameEpoch: 42, freshnessToken: 'frozen' } });
            }
            if (url.pathname === '/api/things/bulk-transfer') {
                state.transfer = request.postDataJSON();
                return route.fulfill({ status: 409, json: { success: false, error: 'Destination cannot accept all items.' } });
            }
            if (request.method() !== 'GET') {
                state.writes.push(`${request.method()} ${url.pathname}`);
                return route.fulfill({ status: 405, json: { success: false, error: 'Writes are disabled in this fixture.' } });
            }
            if (url.pathname === '/api/item-catalogue') {
                if (state.gate) await state.gate;
                return route.fulfill(state.failure || { json: state.catalogue });
            }
            if (url.pathname === '/api/player/ability-selection') return route.fulfill({ json: { success: true, abilitySelection: { pending: false } } });
            return route.fulfill({ json: { success: true, attributes: {}, history: [], player: { quests: [], completedQuests: [] }, routeKnowledge: [] } });
        }
        const root = path.join(ROOT, url.pathname.startsWith('/assets/') ? 'assets' : 'public');
        const relative = url.pathname.startsWith('/assets/') ? url.pathname.slice('/assets'.length) : url.pathname;
        const file = path.resolve(root, `.${decodeURIComponent(relative)}`);
        if (file.startsWith(`${root}${path.sep}`) && fs.existsSync(file) && fs.statSync(file).isFile()) {
            const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
            return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
        }
        return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(`${ORIGIN}/`, { waitUntil: 'domcontentloaded' });
    return state;
}


async function renderFixture(page, mode, holder = { type: 'player', id: 'player_fixture' }) {
    await page.evaluate(({ mode, holder }) => {
        const grid = document.createElement('div');
        grid.id = 'family-test-grid';
        grid.className = 'thing-collection-grid';
        Object.assign(grid.style, { position: 'fixed', top: '150px', left: '400px', width: '500px', zIndex: '10000', background: '#20283f' });
        document.body.append(grid);
        const panelKey = 'npcInventory';
        setThingListViewState(panelKey, mode);
        const items = [
            { id: 'item_common', name: 'Test Lamp', description: 'A common lamp.', thingType: 'item', rarity: 'common', level: 2, count: 2, imageId: 'fixture-common', holder },
            { id: 'item_rare', name: 'Test Lamp', description: 'A rare lamp.', thingType: 'item', rarity: 'rare', level: 4, count: 1, imageId: 'fixture-rare', holder },
            { id: 'item_other', name: 'Other Item', description: 'Another object.', thingType: 'item', rarity: 'common', level: 3, count: 1, imageId: 'fixture-other', holder }
        ];
        renderThingCollectionPanel({ items, panelKey, grid,
            buildCard: (item, options) => buildThingCollectionEntry(item, { ...options, enableTooltip: true, contextMenuOptions: { context: 'container-player-inventory' } }) });
    }, { mode, holder });
}

for (const mode of ['classic', 'grid', 'small-grid', 'table']) {
    test(`native ${mode} collection groups same-holder records and expands at its anchor`, async ({ page }) => {
        const state = await installFixture(page);
        await renderFixture(page, mode);
        const grid = page.locator('#family-test-grid');
        await expect(grid).toHaveAttribute('data-view-mode', mode);
        if (mode === 'table') await expect(grid.locator('table.thing-table')).toHaveCount(1);
        else await expect(grid).toHaveClass(new RegExp(`thing-collection-view--${mode}`));
        const parent = grid.locator('.thing-family-parent');
        await expect(parent).toHaveCount(1);
        await expect(grid.locator('[data-thing-id="item_other"]')).toHaveCount(1);
        await expect(parent).toHaveAttribute('aria-label', /3 items/);
        await expect(parent.locator('.thing-count-badge')).toHaveText('3');
        await parent.focus();
        await expect(parent).toBeFocused();
        await page.keyboard.press('Enter');
        expect(state.errors).toEqual([]);
        const popup = page.locator('.thing-family-expansion');
        await expect(popup).toBeVisible();
        await expect(popup.locator('[data-thing-id="item_common"]')).toHaveCount(1);
        await expect(popup.locator('[data-thing-id="item_rare"]')).toHaveCount(1);
        await expect(popup.locator('[data-thing-id="item_common"] .thing-count-badge')).toHaveText('L.22');
        await expect(popup.locator('[data-thing-id="item_rare"] .thing-count-badge')).toHaveText('L.41');
        await expect.poll(async () => {
            const [original, top] = await Promise.all([parent.boundingBox(), popup.locator('.thing-family-expansion__top .thing-family-parent').boundingBox()]);
            return Math.max(Math.abs(top.x - original.x), Math.abs(top.y - original.y));
        }).toBeLessThanOrEqual(1);
        await page.screenshot({ path: `tmp/item-family-${mode}.png` });
        await page.keyboard.press('Escape');
        await expect(popup).toHaveCount(0);
        expect(state.errors).toEqual([]);
    });
}

test('expansion inside native modal stays in its portal and is disposed when owner rerenders', async ({ page }) => {
    const state = await installFixture(page);
    await renderFixture(page, 'grid', { type: 'container', id: 'container_fixture' });
    await page.evaluate(() => {
        const dialog = document.createElement('dialog');
        dialog.id = 'family-test-dialog';
        Object.assign(dialog.style, { width: '700px', height: '420px' });
        document.body.append(dialog); dialog.append(document.querySelector('#family-test-grid'));
        Object.assign(document.querySelector('#family-test-grid').style, { position: 'static', width: '500px' });
        dialog.showModal();
    });
    const parent = page.locator('#family-test-grid .thing-family-parent');
    await parent.click();
    const popup = page.locator('#family-test-dialog .thing-family-expansion');
    await expect(popup).toBeVisible();
    await expect(popup.locator('[data-thing-id="item_common"]')).toHaveCount(1);
    await page.screenshot({ path: 'tmp/item-family-modal.png' });
    await page.evaluate(() => {
        const grid = document.querySelector('#family-test-grid');
        renderThingCollectionPanel({ items: [], panelKey: 'npcInventory', grid });
    });
    await expect(page.locator('.thing-family-expansion')).toHaveCount(0);
    expect(state.errors).toEqual([]);
});

test.describe('touch interaction', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 700 } });
    test('tap expands the group and tap outside dismisses it', async ({ page }) => {
        const state = await installFixture(page);
        await renderFixture(page, 'grid', { type: 'location', id: 'location_fixture' });
        await page.evaluate(() => Object.assign(document.querySelector('#family-test-grid').style, { left: '20px', width: '340px' }));
        const parent = page.locator('#family-test-grid .thing-family-parent');
        await parent.tap();
        await expect(page.locator('.thing-family-expansion')).toBeVisible();
        await page.screenshot({ path: 'tmp/item-family-touch.png' });
        await page.touchscreen.tap(370, 600);
        await expect(page.locator('.thing-family-expansion')).toHaveCount(0);
        expect(state.errors).toEqual([]);
    });
});


test('aggregate drag submits only its visible member snapshot and reports rejected all-member transfer', async ({ page }) => {
    const state = await installFixture(page);
    await renderFixture(page, 'grid', { type: 'container', id: 'source_container' });
    await page.evaluate(() => {
        const destination = document.createElement('div');
        destination.id = 'family-test-destination'; destination.className = 'inventory-drop-target';
        destination.dataset.ownerId = 'destination_npc'; destination.dataset.ownerType = 'npc';
        Object.assign(destination.style, { position: 'fixed', top: '400px', left: '700px', width: '100px', height: '100px', zIndex: '10000' });
        document.body.append(destination);
        const source = document.querySelector('#family-test-grid .thing-family-parent');
        const transfer = new DataTransfer();
        source.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: transfer }));
        destination.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }));
    });
    await expect.poll(() => state.transfer).toBeTruthy();
    expect(state.transfer).toEqual({ sourceHolder: { type: 'container', id: 'source_container' },
        destinationHolder: { type: 'npc', id: 'destination_npc' },
        members: [{ thingId: 'item_common', count: 2 }, { thingId: 'item_rare', count: 1 }], gameEpoch: 42, freshnessToken: 'frozen' });
    await expect(page.getByRole('dialog', { name: 'Operation stopped' })).toContainText('Destination cannot accept all items.');
    await expect(page.locator('#family-test-grid .thing-family-parent')).toHaveCount(1);
    expect(state.errors).toEqual([]);
});

test('same-name items from different real holders never share a grouped parent', async ({ page }) => {
    await installFixture(page);
    const groups = await page.evaluate(() => window.AIRPG_ITEM_FAMILY_COLLECTIONS.group([
        { id: 'a', name: 'Shared Name', thingType: 'item', count: 1, holder: { type: 'player', id: 'p' } },
        { id: 'b', name: 'Shared Name', thingType: 'item', count: 1, holder: { type: 'player', id: 'p' } },
        { id: 'c', name: 'Shared Name', thingType: 'item', count: 1, holder: { type: 'npc', id: 'n' } },
        { id: 'd', name: 'Shared Name', thingType: 'item', count: 1, holder: { type: 'container', id: 'c' } },
        { id: 'e', name: 'Shared Name', thingType: 'item', count: 1, holder: { type: 'location', id: 'l' } }
    ], 'playerInventory').map(group => group.itemFamilyGroup ? group.members.map(member => member.id) : [group.id]));
    expect(groups).toEqual([['a', 'b'], ['c'], ['d'], ['e']]);
});

test('parent summary and expanded child use their native distinct tooltips', async ({ page }) => {
    const state = await installFixture(page);
    await renderFixture(page, 'grid');
    const parent = page.locator('#family-test-grid .thing-family-parent');
    const tooltip = page.locator('#inventoryTooltip');
    await parent.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('L.2'); await expect(tooltip).toContainText('L.4');
    await expect(tooltip).toContainText('Click to expand');
    await parent.click();
    const child = page.locator('.thing-family-expansion [data-thing-id="item_common"]');
    await child.hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('A common lamp.');
    await expect(tooltip).not.toContainText('Click to expand');
    expect(state.errors).toEqual([]);
});

test('native crafting and module workbench retain lookup IDs before grouped cards expand', async ({ page }) => {
    const state = await installFixture(page);
    const result = await page.evaluate(() => {
        const holder = { type: 'player', id: 'fixture-player' };
        const base = { name: 'Shared Part', description: 'A component.', thingType: 'item', rarity: 'common', level: 2, count: 1, holder, imageId: 'fixture' };
        const first = { ...base, id: 'component_a' }, second = { ...base, id: 'component_b' };
        renderCraftingInventory([first, second]);
        moduleWorkbenchState.inventory = [{ ...first, moduleType: 'core' }, { ...second, moduleType: 'core' }];
        renderModuleWorkbenchInventory();
        return { crafting: [...craftingInventoryLookup.keys()].sort(), modules: [...moduleWorkbenchState.inventoryLookup.keys()].sort(),
            craftingGroups: craftingInventoryGrid.querySelectorAll('.thing-family-parent').length,
            moduleGroups: moduleWorkbenchInventoryGrid.querySelectorAll('.thing-family-parent').length };
    });
    expect(result).toEqual({ crafting: ['component_a', 'component_b'], modules: ['component_a', 'component_b'], craftingGroups: 1, moduleGroups: 1 });
    expect(state.errors).toEqual([]);
});

test('expanded child native context menu stays open with its parent and closes on dismissal', async ({ page }) => {
    const state = await installFixture(page);
    await renderFixture(page, 'grid');
    await page.locator('#family-test-grid .thing-family-parent').click();
    const popup = page.locator('.thing-family-expansion');
    const child = popup.locator('[data-thing-id="item_common"]');
    await child.click({ button: 'right' });
    await expect(popup).toBeVisible();
    const menu = page.locator('.entity-context-menu--floating.is-open');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(popup).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(popup).toHaveCount(0);
    expect(state.errors).toEqual([]);
});
