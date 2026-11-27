const { test, expect } = require('@playwright/test');
const path = require('node:path');

const scripts = path.resolve(__dirname, '../../public/js');

for (const surface of ['chat', 'page feedback']) {
    test(`${surface} shows a dismissible warning for the filtered model tag`, async ({ page }) => {
        await page.setContent('<button id="trigger" type="button">Current action</button>');
        await page.addScriptTag({ path: path.join(scripts, 'widgets/overlays.js') });
        await page.addScriptTag({ path: path.join(scripts, 'page-feedback.js') });
        if (surface === 'chat') await page.addScriptTag({ path: path.join(scripts, 'chat.js') });

        const trigger = page.locator('#trigger');
        await trigger.focus();
        await page.evaluate(source => {
            const data = JSON.stringify({ type: 'model_think_tag_filtered' });
            if (source === 'chat') {
                Object.create(AIRPGChat.prototype).handleWebSocketMessage({ data });
                return;
            }
            window.WebSocket = class extends EventTarget {};
            window.AIRPG_PAGE_FEEDBACK.connect();
            window.AIRPG_PAGE_FEEDBACK.socket.dispatchEvent(new MessageEvent('message', { data }));
        }, surface);

        const dialog = page.getByRole('dialog', { name: 'Model reasoning tag filtered' });
        await expect(dialog).toBeVisible();
        await expect(dialog).toContainText('The model returned a </think> tag.');
        await expect(dialog).toContainText('This may mean reasoning is enabled, or it may be a mistake by the model.');
        await expect(dialog).toContainText('Further </think> tags will be filtered out this session.');
        await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
    });
}
