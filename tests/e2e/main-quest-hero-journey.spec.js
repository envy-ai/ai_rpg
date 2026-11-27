const { test, expect } = require('@playwright/test');

test('main quest offer defaults off, supports keyboard selection, cancel and submits the selected option', async ({ page }) => {
    const starts = [];
    await page.route('**/api/main-quest', route => route.fulfill({ json: {
        success: true, enabled: true, gameLoaded: true, offer: { state: 'declined' }, active: null, history: []
    } }));
    await page.route('**/api/main-quest/start', async route => {
        starts.push(route.request().postDataJSON());
        await route.fulfill({ status: 202, json: { success: true, started: true } });
    });
    await page.goto('/');
    await page.waitForFunction(() => typeof window.AIRPG_MAIN_QUEST?.openOffer === 'function');
    await page.waitForFunction(() => document.querySelector('#mainQuestOfferModal')?.dataset.modalRegistered !== 'pending');
    await expect.poll(async () => await page.evaluate(() => {
        window.AIRPG_MAIN_QUEST.openOffer();
        return !document.querySelector('#mainQuestOfferModal').hidden;
    })).toBe(true);
    const checkbox = page.locator('#mainQuestOfferHeroJourney');
    await expect(checkbox).toBeVisible();
    await expect(checkbox).not.toBeChecked();
    await expect(page.locator('#mainQuestOfferStageMin')).toHaveValue('8');
    await expect(page.locator('#mainQuestOfferStageMax')).toHaveValue('12');
    await expect(page.locator('#mainQuestOfferSubstageMin')).toHaveValue('3');
    await expect(page.locator('#mainQuestOfferSubstageMax')).toHaveValue('5');
    await checkbox.focus();
    await page.keyboard.press('Space');
    await expect(checkbox).toBeChecked();
    await expect(page.locator('#mainQuestOfferStageMin')).toHaveValue('12');
    await expect(page.locator('#mainQuestOfferStageMax')).toHaveValue('12');
    await expect(page.locator('#mainQuestOfferStageMin')).toBeDisabled();
    await expect(page.locator('#mainQuestOfferStageMax')).toBeDisabled();
    await page.locator('#mainQuestOfferLaterBtn').click();
    await expect(page.locator('#mainQuestOfferModal')).toBeHidden();
    expect(starts).toHaveLength(0);
    await page.evaluate(() => window.AIRPG_MAIN_QUEST.openOffer());
    await expect(checkbox).not.toBeChecked();
    await checkbox.check();
    await page.locator('#mainQuestOfferGoal').fill('Find my sister.');
    await page.locator('#mainQuestOfferStartBtn').click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0]).toMatchObject({ goal: 'Find my sister.', followHeroJourney: true, stageRange: { min: 12, max: 12 }, substageRange: { min: 3, max: 5 } });
    await expect(page.locator('#mainQuestOfferModal')).toBeHidden();
});

test('manual offer Escape cancels and an unchecked start sends false', async ({ page }) => {
    const starts = [];
    await page.route('**/api/main-quest', route => route.fulfill({ json: {
        success: true, enabled: true, gameLoaded: true, offer: { state: 'declined' }, active: null, history: []
    } }));
    await page.route('**/api/main-quest/start', async route => {
        starts.push(route.request().postDataJSON());
        await route.fulfill({ status: 202, json: { success: true, started: true } });
    });
    await page.goto('/');
    await page.waitForFunction(() => typeof window.AIRPG_MAIN_QUEST?.openOffer === 'function');
    await expect.poll(async () => await page.evaluate(() => {
        window.AIRPG_MAIN_QUEST.openOffer();
        return !document.querySelector('#mainQuestOfferModal').hidden;
    })).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator('#mainQuestOfferModal')).toBeHidden();
    expect(starts).toHaveLength(0);
    await page.evaluate(() => window.AIRPG_MAIN_QUEST.openOffer());
    await expect(page.locator('#mainQuestOfferHeroJourney')).not.toBeChecked();
    await page.locator('#mainQuestOfferStartBtn').click();
    await expect.poll(() => starts.length).toBe(1);
    expect(starts[0].followHeroJourney).toBe(false);
});
