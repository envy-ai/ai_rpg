const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { test, expect } = require('@playwright/test');

const root = path.resolve(__dirname, '../..');
const screenshots = path.join(root, 'tmp', 'map-responsive-screenshots');

test('region and world map canvases fill the available viewport and resize with their tabs', async ({ page }) => {
    test.setTimeout(90000);
    fs.mkdirSync(screenshots, { recursive: true });
    const env = nunjucks.configure(path.join(root, 'views'), { autoescape: false });
    const html = env.render('index.njk', { title: 'Play', currentPage: 'chat', characterPortraitWidth: 1, characterPortraitHeight: 1, modNavigationItems: [], modStyles: [] })
        .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '')
        .replace(/<link\b[^>]*rel="stylesheet"[^>]*>/gi, '');
    await page.setContent(html, { waitUntil: 'domcontentloaded' });
    await page.addStyleTag({ path: path.join(root, 'public/css/main.css') });
    await page.addStyleTag({ path: path.join(root, 'public/css/map.css') });
    await page.addScriptTag({ path: path.join(root, 'public/vendor/cytoscape.min.js') });
    await page.addScriptTag({ path: path.join(root, 'public/js/widgets/controls.js') });
    await page.evaluate(() => { document.getElementById('promptProgressDock').hidden = true; });
    await page.addScriptTag({ path: path.join(root, 'public/js/mobile-adventure-nav.js') });
    await page.evaluate(() => {
        window.testMaps = {};
        window.activateTestMap = async tab => {
            for (const panel of document.querySelectorAll('.tab-panels > .tab-panel')) {
                const active = panel.id === `tab-${tab}`;
                panel.hidden = !active;
                panel.classList.toggle('active', active);
            }
            for (const button of document.querySelectorAll('.tab-bar > .tab-button')) {
                button.classList.toggle('active', button.dataset.tab === tab);
            }
            // The real map is created after its asynchronous data fetch; allow
            // native mobile navigation measurements to settle before mounting.
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const id = tab === 'map' ? 'mapContainer' : 'worldMapContainer';
            const container = document.getElementById(id);
            if (!window.testMaps[id]) {
                window.testMaps[id] = window.cytoscape({ container, elements: [
                    { data: { id: 'a', label: 'North Gate' }, position: { x: 80, y: 80 } },
                    { data: { id: 'b', label: 'Harbor' }, position: { x: 240, y: 170 } },
                    { data: { id: 'ab', source: 'a', target: 'b' } }
                ], layout: { name: 'preset' }, style: [
                    { selector: 'node', style: { label: 'data(label)', 'background-color': '#67e8f9', color: '#fff', width: 28, height: 28, 'text-valign': 'bottom', 'text-margin-y': 5 } },
                    { selector: 'edge', style: { width: 3, 'line-color': '#a78bfa' } }
                ] });
            }
        };
    });
    const sizes = [
        { name: 'phone-portrait', width: 390, height: 844 },
        { name: 'phone-landscape-short', width: 640, height: 320 },
        { name: 'tablet', width: 768, height: 1024 },
        { name: 'desktop', width: 1280, height: 800 }
    ];
    for (const size of sizes) {
        await page.setViewportSize({ width: size.width, height: size.height });
        for (const tab of ['map', 'world-map']) {
            await page.evaluate(tabName => window.activateTestMap(tabName), tab);
            const container = page.locator(tab === 'map' ? '#mapContainer' : '#worldMapContainer');
            const other = page.locator(tab === 'map' ? '#tab-world-map' : '#tab-map');
            await expect(container).toBeVisible();
            await expect(other).toBeHidden();
            await expect.poll(async () => container.evaluate(element => {
                const rect = element.getBoundingClientRect();
                const canvas = element.querySelector('canvas');
                if (!canvas) return 100000;
                const graph = canvas.getBoundingClientRect();
                return Math.max(Math.abs(graph.width - rect.width), Math.abs(graph.height - rect.height));
            }), `${size.name} ${tab} canvas must track its map`).toBeLessThan(3);
            const geometry = await container.evaluate(element => {
                const rect = element.getBoundingClientRect();
                return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right, height: rect.height,
                    viewportWidth: innerWidth, viewportHeight: innerHeight, documentWidth: document.documentElement.scrollWidth,
                    documentHeight: document.documentElement.scrollHeight };
            });
            expect(geometry.left).toBeGreaterThanOrEqual(-1);
            expect(geometry.right).toBeLessThanOrEqual(size.width + 1);
            expect(geometry.bottom).toBeLessThanOrEqual(size.height + 1);
            expect(size.height - geometry.bottom).toBeLessThan(36);
            expect(geometry.height).toBeGreaterThan(30);
            expect(geometry.documentWidth).toBeLessThanOrEqual(size.width + 1);
            expect(geometry.documentHeight).toBeLessThanOrEqual(size.height + 1);
            if ((size.name === 'phone-portrait' && tab === 'map') || (size.name === 'phone-landscape-short' && tab === 'world-map') || (size.name === 'desktop' && tab === 'map')) {
                await page.evaluate(tabName => { window.testMaps[tabName === 'map' ? 'mapContainer' : 'worldMapContainer'].fit(undefined, 10); }, tab);
                await page.screenshot({ path: path.join(screenshots, `${size.name}-${tab}.png`) });
            }
        }
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(async () => {
        await window.activateTestMap('map');
        const dock = document.getElementById('promptProgressDock');
        dock.hidden = false;
        dock.textContent = 'Generating response…';
    });
    await expect(page.locator('body > .container')).toHaveClass(/mobile-play-navigation-active/);
    await expect.poll(() => page.evaluate(() => {
        const map = document.getElementById('mapContainer').getBoundingClientRect();
        const dock = document.getElementById('promptProgressDock').getBoundingClientRect();
        return dock.height > 0 && map.bottom <= dock.top + 1 && dock.top - map.bottom < 36;
    })).toBe(true);
    await page.evaluate(() => { window.testMaps.mapContainer.fit(undefined, 30); });
    await page.screenshot({ path: path.join(screenshots, 'phone-portrait-map-visible-dock.png') });

    await page.evaluate(() => {
        const map = document.getElementById('tab-map'); map.hidden = true; map.classList.remove('active');
        const adventure = document.getElementById('tab-adventure'); adventure.hidden = false; adventure.classList.add('active');
        document.getElementById('promptProgressDock').hidden = true;
        const tallContent = document.createElement('div');
        tallContent.textContent = 'Long adventure content';
        tallContent.style.height = '1400px';
        document.getElementById('mobileAdventureLocationPane').appendChild(tallContent);
    });
    await expect(page.locator('#tab-map')).toBeHidden();
    await expect(page.locator('#tab-world-map')).toBeHidden();
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).overflowY)).toBe('auto');
    expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
    await page.evaluate(() => window.scrollTo(0, 100));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
});
