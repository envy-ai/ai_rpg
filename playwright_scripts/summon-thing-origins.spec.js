const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

test('summon chooser searches nested holder and container breadcrumbs and selects by keyboard', async ({ page }) => {
    const root = path.resolve(__dirname, '..');
    const source = fs.readFileSync(path.join(root, 'views/index.njk'), 'utf8');
    const start = source.indexOf('        let activeSearchSelectionModal = null;');
    const end = source.indexOf('        function resolveRegionIdFromLocationRecord(', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.evaluate(() => { window.AIRPG_WIDGETS = {}; });
    await page.addScriptTag({ path: path.join(root, 'public/js/widgets/overlays.js') });
    await page.addScriptTag({ path: path.join(root, 'public/js/widgets/modal-stack.js') });
    await page.evaluate(script => {
        const things = [
            { id: 'crate', name: 'Requested Supply Crate', thingType: 'item', isContainer: true, containedThingIds: ['inner'], metadata: {} },
            { id: 'inner', name: 'Seed crate', thingType: 'item', isContainer: true, containedThingIds: ['seed'], metadata: { containerId: 'crate' } },
            { id: 'seed', name: 'Golden Seed', thingType: 'item', metadata: { containerId: 'inner' } },
            { id: 'loose', name: 'Loose here', thingType: 'item', metadata: { locationId: 'here' } }
        ];
        window.fetch = async url => ({ ok: true, json: async () => url === '/api/players'
            ? { success: true, currentPlayer: 'player', players: [{ id: 'player', name: 'Player', locationId: 'here', inventory: [] }, { id: 'exis', name: 'Exis', locationId: 'remote', inventory: [{ id: 'crate' }] }] }
            : { success: true, things } });
        window.AIRPG_PAGE_FEEDBACK = { showError(error) { throw error; } };
        const init = new Function('things', `
            const getLocationMenuContext = () => ({ id: 'here' });
            const clearLocationMenuContext = () => {};
            const loadTeleportLocationOptions = async () => [{ id: 'remote', label: 'Docks' }, { id: 'here', label: 'Here' }];
            const resolveThingBooleanFlag = (thing, key) => Boolean(thing[key] ?? thing.metadata?.[key]);
            const showLocationOverlay = () => {}, hideLocationOverlay = () => {};
            const teleportThingToLocation = async (thing, location) => { window.selectedSummon = { id: thing.id, location }; return {}; };
            ${script}
            window.openSummonFixture = openSummonThingModal;
        `);
        init(things);
    }, source.slice(start, end));
    await page.evaluate(() => window.openSummonFixture());
    const filter = page.getByRole('searchbox', { name: 'Filter items or scenery by name, type, or origin' });
    await expect(filter).toBeEnabled();
    await expect(filter).toBeFocused();
    const seed = page.getByRole('button', { name: /Golden Seed/ });
    await expect(seed).toContainText("Exis's inventory › Requested Supply Crate › Seed crate");
    await expect(page.getByRole('button', { name: /Loose here/ })).toHaveCount(0);
    await filter.fill('Exis');
    await expect(seed).toBeVisible();
    await filter.fill('Seed crate');
    await expect(seed).toBeVisible();
    await filter.fill('Golden Seed');
    await seed.focus();
    await expect(seed).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => window.selectedSummon)).toEqual({ id: 'seed', location: 'here' });
});
