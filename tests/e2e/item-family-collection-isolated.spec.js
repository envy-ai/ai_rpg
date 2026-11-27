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
            rarityDefinitions: rarities, needBarDefinitions: [], pointPoolFormulas: {}, familyQuantitySelectionEnabled: true, itemFamilyCapabilities: { familySchemaVersion: 3, migrationReview: true, aggregateTransfer: true }
        }) });
        if (url.pathname === '/js/item-selection-service.js') return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(ROOT, 'ItemSelectionService.js')) });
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
            if (url.pathname === '/api/things/item_common' && request.method() === 'PUT' && state.allowStackEdit) {
                state.lastWrite = { path: url.pathname, body: request.postDataJSON() };
                return route.fulfill({ json: { success: true, thing: { id: 'item_common', name: 'Test Lamp', ...state.lastWrite.body } } });
            }
            if (request.method() !== 'GET') {
                state.writes.push(`${request.method()} ${url.pathname}`);
                state.lastWrite = { path: url.pathname, body: request.postDataJSON() };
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
        renderThingCollectionPanel({ items, panelKey, grid, tableConfig: { showLevel: true },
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
        await expect(parent.locator('.thing-count-badge')).toHaveText('L.2-43');
        await expect(parent.locator('.thing-level-badge')).toHaveText('L.2-4');
        if (mode === 'table') await expect(parent.locator('.thing-table-row__level')).toHaveText('2-4');
        await parent.locator('.thing-family-parent__image').evaluate(icon => renderThingCountOverlay(icon, '1'));
        await expect(parent.locator('.thing-count-badge')).toHaveText('L.2-43');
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

test('crafting Add family stages exact members in one logical slot', async ({ page }) => {
    const state = await installFixture(page);
    await page.waitForLoadState('networkidle');
    await page.evaluate(async () => {
        const holder = { type: 'player', id: 'fixture-player' };
        const base = { name: 'Shared Part', description: 'A component.', thingType: 'item', rarity: 'common', level: 2, count: 2, holder };
        window.currentPlayerData = { id: 'fixture-player', inventory: [{ ...base, id: 'component_a' }, { ...base, id: 'component_b', level: 4 }] };
        window.currentNpcData.set('fixture-player', window.currentPlayerData);
        await openCraftingModal({ mode: 'craft' });
        renderCraftingInventory(window.currentPlayerData.inventory);
    });
    await page.locator('#craftingInventoryGrid .thing-family-parent').click();
    await page.getByRole('button', { name: 'Add family' }).click();
    await page.getByRole('button', { name: 'All of everything' }).click();
    expect(await page.evaluate(() => ({ holder: window.AIRPG_ITEM_FAMILY_COLLECTIONS.holder(craftingInventoryLookup.get('component_a'), 'craftingInventory'), player: window.currentPlayerData?.id, inventory: getLatestPlayerData()?.inventory?.map(item => item.id) }))).toEqual({ holder: { type: 'player', id: 'fixture-player' }, player: 'fixture-player', inventory: ['component_a', 'component_b'] });
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => page.evaluate(() => craftingSlotAssignments.get(0)?.members.length)).toBe(2);
    expect(await page.evaluate(() => craftingSlotAssignments.get(0).members.map(({ thing, quantity }) => [thing.id, quantity]))).toEqual([['component_a', 2], ['component_b', 2]]);
    expect(await page.evaluate(() => craftingSlotAssignments.size)).toBe(1);
    expect(await page.evaluate(() => buildCraftingPayload().slots)).toEqual([
        { slotIndex: 0, thingId: 'component_a', quantity: 2, name: 'Shared Part' },
        { slotIndex: 0, thingId: 'component_b', quantity: 2, name: 'Shared Part' }
    ]);
    await page.getByRole('button', { name: 'Edit quantities' }).click();
    await expect(page.locator('#familyQuantity0')).toHaveValue('2');
    await expect(page.locator('#familyQuantity1')).toHaveValue('2');
    await page.locator('.family-quantity-modal').getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await page.evaluate(() => craftingSlotAssignments.get(0).selectedQuantity)).toBe(4);
    expect(state.errors).toEqual([]);
});

for (const mode of ['craft', 'process']) {
    test(`${mode} stages one available item without a quantity dialog`, async ({ page }) => {
        const state = await installFixture(page);
        await page.waitForLoadState('networkidle');
        await page.evaluate(async mode => {
            const item = { id: 'single_part', name: 'Single Part', description: 'A component.', thingType: 'item',
                rarity: 'common', level: 2, count: 1, holder: { type: 'player', id: 'fixture-player' } };
            window.currentPlayerData = { id: 'fixture-player', inventory: [item] };
            window.currentNpcData.set('fixture-player', window.currentPlayerData);
            await openCraftingModal({ mode });
            renderCraftingInventory(window.currentPlayerData.inventory);
            assignItemToCraftingSlot(0, item.id);
        }, mode);
        await expect.poll(() => page.evaluate(() => craftingSlotAssignments.get(0)?.selectedQuantity)).toBe(1);
        await expect(page.locator('.family-quantity-modal')).toHaveCount(0);
        expect(await page.evaluate(() => buildCraftingPayload().slots)).toEqual([
            { slotIndex: 0, thingId: 'single_part', quantity: 1, name: 'Single Part' }
        ]);
        expect(await page.evaluate(() => window.currentPlayerData.inventory[0].count)).toBe(1);
        expect(state.errors).toEqual([]);
    });
}

test('salvaging one available item advances to the salvage intent dialog', async ({ page }) => {
    const state = await installFixture(page);
    await page.waitForLoadState('networkidle');
    await page.evaluate(async () => {
        const item = { id: 'single_salvage', name: 'Single Part', description: 'A component.', thingType: 'item',
            rarity: 'common', level: 2, count: 1, isSalvageable: true, holder: { type: 'player', id: 'fixture-player' } };
        window.currentPlayerData = { id: 'fixture-player', inventory: [item] };
        window.currentNpcData.set('fixture-player', window.currentPlayerData);
        renderCraftingInventory(window.currentPlayerData.inventory);
        await openSalvageIntentModal({ thingId: item.id, thing: item, family: { members: [item], panelKey: 'craftingInventory' } });
    });
    await expect(page.locator('.family-quantity-modal')).toHaveCount(0);
    await expect(page.locator('#salvageIntentModal')).toBeVisible();
    expect(await page.evaluate(() => salvageIntentContext.selectedMembers.map(({ thing, quantity }) => [thing.id, quantity]))).toEqual([['single_salvage', 1]]);
    expect(state.errors).toEqual([]);
});

test('invalid singleton salvage quantity reaches the native error dialog', async ({ page }) => {
    const state = await installFixture(page);
    await page.waitForLoadState('networkidle');
    await page.evaluate(async () => {
        const item = { id: 'invalid_salvage', name: 'Single Part', description: 'A component.', thingType: 'item',
            rarity: 'common', level: 2, count: 1, isSalvageable: true, holder: { type: 'player', id: 'fixture-player' } };
        window.currentPlayerData = { id: 'fixture-player', inventory: [item] };
        window.currentNpcData.set('fixture-player', window.currentPlayerData);
        renderCraftingInventory(window.currentPlayerData.inventory);
        item.count = -1;
        await openSalvageIntentModal({ thingId: item.id, thing: item, family: { members: [item], panelKey: 'craftingInventory' } });
    });
    await expect(page.getByRole('dialog', { name: 'Operation stopped' })).toContainText('items.invalid_salvage.count');
    await expect(page.locator('#salvageIntentModal')).toBeHidden();
    await expect(page.locator('.family-quantity-modal')).toHaveCount(0);
    expect(state.errors).toEqual([]);
});

test('processing staged family quantities never change inventory or cached source counts', async ({ page }) => {
    const state = await installFixture(page);
    await page.waitForLoadState('networkidle');
    await page.evaluate(async () => {
        const holder = { type: 'player', id: 'fixture-player' };
        const base = { name: 'Shared Part', description: 'A component.', thingType: 'item', rarity: 'common', level: 2, holder };
        window.currentPlayerData = { id: 'fixture-player', inventory: [
            { ...base, id: 'component_a', count: 7 }, { ...base, id: 'component_b', level: 4, count: 3 }
        ] };
        window.currentNpcData.set('fixture-player', window.currentPlayerData);
        await openCraftingModal({ mode: 'process' });
        renderCraftingInventory(window.currentPlayerData.inventory);
    });
    const counts = () => page.evaluate(() => ({
        inventory: window.currentPlayerData.inventory.map(({ id, count }) => [id, count]),
        cache: ['component_a', 'component_b'].map(id => [id, window.currentThingData.get(id)?.count])
    }));
    const original = { inventory: [['component_a', 7], ['component_b', 3]], cache: [['component_a', 7], ['component_b', 3]] };
    expect(await counts()).toEqual(original);
    await page.locator('#craftingInventoryGrid .thing-family-parent').click();
    await page.getByRole('button', { name: 'Add family' }).click();
    await page.locator('#familyQuantity0').fill('4');
    await page.locator('#familyQuantity1').fill('2');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => page.evaluate(() => craftingSlotAssignments.get(0)?.selectedQuantity)).toBe(6);
    expect(await counts()).toEqual(original);

    await page.getByRole('button', { name: 'Edit quantities' }).click();
    await page.locator('#familyQuantity0').fill('1');
    await page.locator('.family-quantity-modal').getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await counts()).toEqual(original);
    expect(await page.evaluate(() => craftingSlotAssignments.get(0).selectedQuantity)).toBe(6);
    await page.getByRole('button', { name: 'Edit quantities' }).click();
    await page.locator('#familyQuantity0').fill('1');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => page.evaluate(() => craftingSlotAssignments.get(0)?.selectedQuantity)).toBe(3);
    expect(await counts()).toEqual(original);

    await page.locator('#craftingSlots').getByRole('button', { name: 'Remove' }).click();
    expect(await counts()).toEqual(original);
    expect(await page.evaluate(() => craftingSlotAssignments.size)).toBe(0);
    await expect(page.locator('#craftingInventoryGrid .thing-family-parent')).toHaveAttribute('aria-label', /10 items/);
    await page.locator('#craftingInventoryGrid .thing-family-parent').dragTo(page.locator('#craftingSlots .crafting-slot').first());
    await expect(page.locator('.family-quantity-modal')).toBeVisible();
    await expect(page.locator('#familyQuantity0')).toHaveValue('1');
    await expect(page.locator('#familyQuantity1')).toHaveValue('0');
    await expect(page.locator('.family-quantity-table tbody tr').nth(0)).toContainText('7 available');
    await expect(page.locator('.family-quantity-table tbody tr').nth(1)).toContainText('3 available');
    await page.getByRole('button', { name: 'All of everything' }).click();
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => page.evaluate(() => craftingSlotAssignments.get(0)?.selectedQuantity)).toBe(10);
    expect(await counts()).toEqual(original);
    await page.locator('#craftingModalCloseBtn').click();
    expect(await counts()).toEqual(original);
    expect(state.writes.filter(request => request !== 'POST /api/images/request')).toEqual([]);
    expect(state.preview).toBeUndefined();
    expect(state.transfer).toBeUndefined();
    expect(state.errors).toEqual([]);
});

test('processing accepts current mixed-level location family and rejects a stale source', async ({ page }) => {
    const state = await installFixture(page);
    await page.waitForLoadState('networkidle');
    await page.evaluate(async () => {
        const items = [2, 3, 4, 5].map((level, index) => ({
            id: `fragment_${index}`, name: 'Fused Circuit Board Fragment', description: 'Salvageable component.',
            thingType: 'item', rarity: 'common', level, count: index + 1,
            metadata: { locationId: 'loc_workshop', itemFamilyId: 'family_circuit' }
        }));
        window.currentPlayerData = { id: 'fixture-player', inventory: [] };
        window.currentNpcData.set('fixture-player', window.currentPlayerData);
        lastRenderedLocation = { id: 'loc_workshop' };
        window.lastRenderedLocation = lastRenderedLocation;
        currentLocationThingCollections = { locationId: 'loc_workshop', items, allItems: items, scenery: [], containerContents: [] };
        await openCraftingModal({ mode: 'process' });
        // A location refresh caches native records without the workbench-only source marker.
        items.forEach(cacheThingData);
    });
    const parent = page.locator('#craftingInventoryGrid .thing-family-parent');
    await parent.dragTo(page.locator('#craftingSlots .crafting-slot').first());
    await page.getByRole('button', { name: 'All of everything' }).click();
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect.poll(() => page.evaluate(() => craftingSlotAssignments.get(0)?.selectedQuantity)).toBe(10);
    expect(await page.evaluate(() => buildCraftingPayload().slots.map(({ thingId, quantity }) => [thingId, quantity]))).toEqual([
        ['fragment_0', 1], ['fragment_1', 2], ['fragment_2', 3], ['fragment_3', 4]
    ]);
    await page.locator('#craftingSlots').getByRole('button', { name: 'Remove' }).click();
    await parent.dragTo(page.locator('#craftingSlots .crafting-slot').first());
    await page.evaluate(() => { currentLocationThingCollections.items = currentLocationThingCollections.items.filter(item => item.id !== 'fragment_0'); });
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.locator('.family-quantity-modal [role=alert]')).toContainText('items.fragment_0.holder');
    await page.getByRole('dialog', { name: 'Operation stopped' }).getByRole('button', { name: 'Close' }).click();
    await page.locator('.family-quantity-modal').getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.evaluate(() => { currentLocationThingCollections.items.push(window.currentThingData.get('fragment_0')); });
    await parent.dragTo(page.locator('#craftingSlots .crafting-slot').first());
    await page.evaluate(() => { window.currentThingData.get('fragment_0').count = 2; });
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.locator('.family-quantity-modal [role=alert]')).toContainText('items.fragment_0.count');
    expect(await page.evaluate(() => craftingSlotAssignments.size)).toBe(0);
    expect(state.writes.filter(request => request !== 'POST /api/images/request')).toEqual([]);
    expect(state.preview).toBeUndefined();
    expect(state.transfer).toBeUndefined();
    expect(state.errors).toEqual([]);
});

test('native error dialog retains Firefox-style message and stack without duplicating V8 message', async ({ page }) => {
    await installFixture(page);
    await page.evaluate(() => window.AIRPG_PAGE_FEEDBACK.showError({ message: 'Selection changed', stack: 'validate@game.js:10:4' }));
    const dialog = page.getByRole('dialog', { name: 'Operation stopped' });
    await expect(dialog.locator('pre')).toContainText('Selection changed');
    await expect(dialog.locator('pre')).toContainText('validate@game.js:10:4');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => window.AIRPG_PAGE_FEEDBACK.showError({ message: 'Selection changed', stack: 'Error: Selection changed\n    at validate (game.js:10:4)' }));
    await expect(dialog.locator('pre')).toHaveText('Error: Selection changed\n    at validate (game.js:10:4)');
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

test('quantity rows render the representative native tooltip and clean it up on close', async ({ page }) => {
    const state = await installFixture(page);
    await page.evaluate(() => {
        window.testPickerResult = 'pending';
        window.AIRPG_FAMILY_QUANTITY_PICKER.request({ name: 'Test Lamp', rarityDefinitions,
            items: [
                { id: 'item_rare', name: 'Test Lamp', description: 'Rare tier description.', thingType: 'item', rarity: 'rare', level: 4, count: 1 },
                { id: 'item_common', name: 'Test Lamp', description: 'Common tier description.', thingType: 'item', rarity: 'common', level: 2, count: 2 }
            ], renderIcon: renderFamilyQuantityIcon }).then(value => { window.testPickerResult = value; });
    });
    const rows = page.locator('.family-quantity-table tbody tr');
    const tooltip = page.locator('#inventoryTooltip');
    await rows.nth(0).locator('.family-quantity-table__icon').hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText('Common tier description.');
    await rows.nth(1).locator('.family-quantity-table__icon').hover();
    await expect(tooltip).toContainText('Rare tier description.');
    for (const [name, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
        await page.setViewportSize({ width, height });
        const icon = rows.nth(1).locator('.family-quantity-table__icon');
        const box = await icon.boundingBox();
        expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1);
        await icon.hover();
        await expect(tooltip).toBeVisible();
        await expect(tooltip).toContainText('Rare tier description.');
        await page.screenshot({ path: `tmp/family-quantity-product-${name}.png` });
    }
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(tooltip).toBeHidden();
    await expect(page.locator('.family-quantity-table__icon')).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.testPickerResult)).toBeNull();
    expect(state.errors).toEqual([]);
});

test('quantity picker fits a long rarity label on a 320px viewport', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await installFixture(page);
    await page.evaluate(() => { window.AIRPG_FAMILY_QUANTITY_PICKER.request({ name: 'Ore',
        rarityDefinitions: [{ key: 'legendary', label: 'Extraordinary/Legendary' }],
        items: [{ id: 'ore_long', name: 'Ore', description: 'Ore.', thingType: 'item', rarity: 'legendary', level: 12, count: 4 }],
        renderIcon: renderFamilyQuantityIcon }); });
    const modal = page.locator('.family-quantity-modal');
    const icon = modal.locator('.family-quantity-table__icon');
    const dimensions = await modal.evaluate(root => {
        const dialog = root.querySelector('.modal__dialog'), table = root.querySelector('table');
        return { dialogOverflow: dialog.scrollWidth - dialog.clientWidth, tableOverflow: table.scrollWidth - table.clientWidth };
    });
    expect(dimensions.dialogOverflow).toBeLessThanOrEqual(1);
    expect(dimensions.tableOverflow).toBeLessThanOrEqual(1);
    const box = await icon.boundingBox();
    expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1);
    await expect(modal.getByRole('button', { name: 'Apply' })).toBeInViewport();
    await modal.getByRole('button', { name: 'Apply' }).click();
    await expect(modal).toHaveCount(0);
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

test('editing an expanded stack closes the family dropdown and saves that stack', async ({ page }) => {
    const state = await installFixture(page);
    state.allowStackEdit = true;
    await renderFixture(page, 'grid');
    await page.locator('#family-test-grid .thing-family-parent').click();
    const popup = page.locator('.thing-family-expansion');
    await popup.locator('[data-thing-id="item_common"]').click({ button: 'right' });
    await page.locator('.entity-context-menu--floating.is-open').getByRole('button', { name: 'Edit', exact: true }).click();

    await expect(popup).toHaveCount(0);
    const modal = page.locator('#thingEditModal');
    await expect(modal).toBeVisible();
    await expect(modal.getByLabel('Item ID')).toHaveValue('item_common');
    const count = modal.getByLabel('Count', { exact: true });
    await expect(count).toHaveValue('2');
    await count.click();
    await count.fill('1');
    await modal.locator('form').evaluate(form => form.requestSubmit());
    await expect.poll(() => state.lastWrite).toEqual({ path: '/api/things/item_common', body: { count: 1 } });
    expect(state.errors).toEqual([]);
});
