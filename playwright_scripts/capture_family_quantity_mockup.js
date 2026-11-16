'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');

const root = path.resolve(__dirname, '..');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const server = http.createServer((req, res) => {
    const file = path.resolve(root, `.${decodeURIComponent(new URL(req.url, 'http://localhost').pathname)}`);
    if (!file.startsWith(`${root}${path.sep}`)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (error, data) => {
        if (error) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(data);
    });
});
(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const browser = await chromium.launch({ headless: true });
    try {
        for (const [name, width, height] of [['desktop', 1280, 900], ['mobile', 390, 844]]) {
            const page = await browser.newPage({ viewport: { width, height } });
            page.on('pageerror', error => { throw error; });
            await page.goto(`http://127.0.0.1:${server.address().port}/tmp/family-quantity-mockup.html`);
            await page.locator('#picker').waitFor({ state: 'visible' });
            await page.screenshot({ path: path.join(root, 'tmp', `family-quantity-mockup-${name}.png`), fullPage: true });
            await page.close();
        }
    } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
