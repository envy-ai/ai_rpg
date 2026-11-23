'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium, firefox } = require('playwright');

(async () => {
    const css = fs.readFileSync('public/css/main.css', 'utf8');
    const browserName = process.env.TEST_BROWSER || 'chromium';
    const browser = await ({ chromium, firefox })[browserName].launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1342, height: 1158 } });
        const surfaces = [
            { name: 'npc-grid', outer: 'npc-inventory-modal', scroll: 'npc-inventory-scroll', grid: 'inventory-grid thing-collection-view--grid' },
            { name: 'npc-small-grid', outer: 'npc-inventory-modal', scroll: 'npc-inventory-scroll', grid: 'inventory-grid thing-collection-view--small-grid' },
            { name: 'npc-classic', outer: 'npc-inventory-modal', scroll: 'npc-inventory-scroll', grid: 'inventory-grid thing-collection-view--classic' },
            { name: 'npc-table', outer: 'npc-inventory-modal', scroll: 'npc-inventory-scroll', grid: 'inventory-grid thing-collection-view--table' },
            { name: 'container', outer: 'thing-container-modal__panel', scroll: '', grid: 'inventory-grid thing-container-modal__dropzone thing-collection-view--grid', ownScroll: true },
            { name: 'barter', outer: 'barter-modal__panel', scroll: '', grid: 'inventory-grid barter-modal__grid thing-collection-view--grid', ownScroll: true },
            { name: 'crafting', outer: 'crafting-modal__inventory', scroll: '', grid: 'crafting-modal__inventory-grid thing-collection-view--grid', ownScroll: true },
            { name: 'module-workbench', outer: 'crafting-modal__inventory', scroll: '', grid: 'crafting-modal__inventory-grid module-workbench__inventory-grid thing-collection-view--grid', ownScroll: true },
            { name: 'location', outer: 'thing-list-panel', scroll: 'test-scroll', grid: 'location-entity-grid thing-collection-view--grid' }
        ];
        for (const surface of surfaces) {
            await page.setContent(`<style>${css}</style><div class="${surface.outer}"><div class="${surface.scroll}" style="height:600px;max-height:none;width:1200px;overflow-y:auto"><div class="${surface.grid}" id="grid" style="${surface.ownScroll ? 'height:600px;max-height:none;width:1200px' : ''}"></div></div></div>`);
            await page.addScriptTag({ path: 'public/js/widgets/overlays.js' });
            await page.evaluate(name => {
                const grid = document.querySelector('#grid');
                const table = name === 'npc-table' ? document.createElement('table') : null;
                if (table) { table.className = 'thing-table'; table.appendChild(document.createElement('tbody')); grid.appendChild(table); }
                for (let i = 0; i < 150; i++) {
                    const item = document.createElement(table ? 'tr' : 'div');
                    item.className = table ? 'thing-table-row probe-item' : name === 'npc-classic' ? 'entity-card location-entity-card inventory-card thing-collection-card thing-collection-entry probe-item' : 'thing-grid-tile probe-item';
                    const host = table ? document.createElement('td') : item;
                    if (table) { host.className = 'thing-table-row__content'; item.appendChild(host); }
                    host.innerHTML = `<button class="entity-context-menu-button">Options</button><div class="entity-context-menu">${'<button class="entity-context-menu-item">Action</button>'.repeat(18)}</div>`;
                    if (!table) host.insertAdjacentHTML('afterbegin', `<div class="entity-icon inventory-icon ${name === 'npc-classic' ? '' : 'thing-grid-tile__icon'}">${i}</div>`);
                    (table ? table.tBodies[0] : grid).appendChild(item);
                }
            }, surface.name);
            const metrics = await page.evaluate(ownScroll => {
                const grid = document.querySelector('#grid'), scroll = ownScroll ? grid : grid.parentElement, last = grid.querySelector('.probe-item:last-child');
                scroll.scrollTop = scroll.scrollHeight;
                const s = scroll.getBoundingClientRect(), t = last.getBoundingClientRect(), menu = last.querySelector('.entity-context-menu');
                return { scrollHeight: scroll.scrollHeight, clientHeight: scroll.clientHeight, scrollTop: scroll.scrollTop,
                    lastTop: t.top - s.top, lastBottom: t.bottom - s.top, menuDisplay: getComputedStyle(menu).display,
                    menuHeight: menu.getBoundingClientRect().height, blankTail: s.bottom - t.bottom };
            }, surface.ownScroll);
            console.log(JSON.stringify({ browserName, surface: surface.name, metrics }));
            if (surface.name === 'npc-grid') await page.screenshot({ path: `tmp/thing-scroll-${browserName}.png` });
            assert.ok(metrics.scrollHeight > metrics.clientHeight, `${surface.name} must be genuinely scrollable`);
            assert.ok(metrics.lastBottom > 0, `${surface.name} last item must remain visible: ${JSON.stringify(metrics)}`);
            assert.ok(metrics.blankTail <= 35, `${surface.name} closed menu must not create blank tail: ${JSON.stringify(metrics)}`);
            const menu = page.locator('.probe-item:last-child .entity-context-menu');
            await menu.evaluate(element => { const trigger = element.previousElementSibling; element.classList.add('entity-context-menu--floating'); window.probePopup = new window.AIRPG_WIDGETS.AnchoredPopup(element, { trigger, portalTarget: document.body }); window.probePopup.open(); });
            assert.notEqual(await page.evaluate(() => getComputedStyle(window.probePopup.root).display), 'none', `${surface.name} open menu displays`);
            await page.evaluate(() => { window.probePopup.close(); window.probePopup.destroy(); });
            assert.equal(await menu.evaluate(element => getComputedStyle(element).display), 'none', `${surface.name} closed menu is removed from layout`);
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
