const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { test, expect } = require('@playwright/test');
const root = path.resolve(__dirname, '..');
const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(root, 'views')), { autoescape: true });

async function shell(page, handler) {
    await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'http://127.0.0.1:4173') return route.abort();
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: env.render('index.njk', { title: 'Reward fixture', currentPage: 'chat', characterPortraitWidth: 3, characterPortraitHeight: 4, clientMessageHistory: { maxMessages: 100, pruneTo: 80 }, currentSetting: {}, gameLoaded: true, availableSkills: [], thingImageBadges: [], thingContextActions: [], thingEditFields: [], playerEditFields: [], rarityDefinitions: [], needBarDefinitions: [], pointPoolFormulas: {} }) });
        if (await handler(route, url)) return;
        if (url.pathname === '/api/player/ability-selection') return route.fulfill({ json: { success: true, abilitySelection: { pending: false } } });
        if (url.pathname === '/api/player/party') return route.fulfill({ json: { success: true, members: [] } });
        if (url.pathname === '/api/players') return route.fulfill({ json: { success: true, players: [] } });
        if (url.pathname.startsWith('/api/')) return route.fulfill({ json: { success: true, attributes: {}, history: [], player: { quests: [], completedQuests: [] }, routeKnowledge: [], favors: [], disciplines: [], techniques: [], formulaVariables: {} } });
        const assetRoot = path.join(root, url.pathname.startsWith('/assets/') ? 'assets' : 'public');
        const relative = url.pathname.startsWith('/assets/') ? url.pathname.slice('/assets'.length) : url.pathname;
        const file = path.resolve(assetRoot, `.${relative}`);
        if (file.startsWith(`${assetRoot}${path.sep}`) && fs.existsSync(file) && fs.statSync(file).isFile()) { const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }; return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) }); }
        return route.fulfill({ status: 404, body: '' });
    });
    await page.goto('http://127.0.0.1:4173/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.AIRPG_CHAT && window.QuestRewardEditor));
}

test('typed property and large item previews prepare exact values and lock committed rewards', async ({ page }) => {
    const prepared = [];
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/quests/reward-benefit-options') { await route.fulfill({ json: { success: true, recipients: [{ id: 'p1', name: 'Ada' }], properties: [{ id: 'r1', name: 'North', kind: 'region', isStub: true }] } }); return true; }
        if (url.pathname.endsWith('/prepare')) { const body = route.request().postDataJSON(); prepared.push(body); const value = body.seed || body; await route.fulfill({ json: { success: true, [body.seed ? 'reward' : 'benefit']: { ...value, id: 'reward_1' }, preview: body.seed ? { name: value.name, level: value.level, capabilities: ['isContainer'] } : { ...value, id: 'reward_1' } } }); return true; }
        return false;
    });
    await page.evaluate(() => { const modal = document.querySelector('#questEditModal'); window.AIRPG_MODAL_STACK.setVisible(modal, true); const benefits = document.createElement('div'); benefits.id = 'fixtureBenefits'; modal.append(benefits); const owner = new window.AIRPG_WIDGETS.ReaderRows(benefits); window.QuestRewardEditor.addBenefitRow(owner, 'property', {}, {}); window.QuestRewardEditor.addBenefitRow(owner, 'individual-favor', { id: 'committed', type: 'individual-favor' }, { committedRewardBenefitIds: ['committed'] }); window.QuestRewardEditor.addLargeRow(new window.AIRPG_WIDGETS.ReaderRows(modal.appendChild(Object.assign(document.createElement('div'), { id: 'fixtureLarge' }))), {}, {}); });
    const property = page.locator('#fixtureBenefits .quest-edit-reward-row').first();
    await property.getByLabel('Property kind').selectOption('region');
    await expect(property.getByLabel('Property', { exact: true }).locator('option[value="r1"]')).toHaveCount(1);
    await property.getByLabel('Property', { exact: true }).selectOption('r1'); await property.getByLabel('Recipient character').selectOption('p1');
    await property.getByLabel('Reward label').fill('Northern grant'); await property.getByLabel('Ownership evidence / reason').fill('Owner consent');
    await property.getByRole('button', { name: 'Prepare reward preview' }).click();
    await expect.poll(() => prepared.length).toBe(1);
    expect(prepared[0]).toMatchObject({ type: 'property', subtype: 'region', targetId: 'r1', recipientCharacterId: 'p1', authority: 'owner-consent', reason: 'Owner consent' });
    const committed = page.locator('#fixtureBenefits .quest-edit-reward-row').nth(1);
    await expect(committed).toContainText('Committed reward'); await expect(committed.getByRole('button', { name: 'Remove' })).toBeDisabled();
    const large = page.locator('#fixtureLarge'); await large.getByLabel('Large item name').fill('Vault'); await large.getByLabel('Absolute item level').fill('4'); await large.getByLabel('Container', { exact: true }).check();
    await large.getByRole('button', { name: 'Prepare reward preview' }).click(); await expect(large).toContainText('Level 4');
    expect(prepared[1].seed).toMatchObject({ name: 'Vault', level: 4, isContainer: true });
    await page.screenshot({ path: path.join(root, 'tmp/quest-reward-editing-browser.png'), fullPage: true });
});

test('ownership editor shows context and submits an explicit release with revision', async ({ page }) => {
    const commands = [];
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/character-ownership/options') { await route.fulfill({ json: { success: true, characters: [{ id: 'p1', name: 'Ada' }] } }); return true; }
        if (url.pathname === '/api/character-ownership/location/l1') { if (route.request().method() === 'POST') commands.push(route.request().postDataJSON()); await route.fulfill({ json: { success: true, ownership: { ownerCharacterId: 'p1', ownerIdentity: { name: 'Ada' }, revision: 7 } } }); return true; }
        return false;
    });
    await page.evaluate(async () => { const root = document.querySelector('#locationEditOwnership'); document.body.append(root); window.testOwner = window.CharacterPropertyUi.mountEditor(root, 'location', 'l1', { contextOwner: { ownerCharacterId: 'p2', ownerIdentity: { name: 'Bob' } } }); await window.testOwner.ready; });
    const editor = page.locator('#locationEditOwnership'); await expect(editor).toContainText('Direct owner: Ada · p1'); await expect(editor).toContainText('Containing region owner (context only): Bob · p2');
    await editor.getByRole('button', { name: 'Release ownership' }).click(); await page.evaluate(() => window.testOwner.save());
    expect(commands).toEqual([{ command: 'release', expectedRevision: 7, expectedOwnerCharacterId: 'p1', reason: 'Administrative ownership change from the property editor.' }]);
});

test('mixed favor providers require an exact eligible refill item', async ({ page }) => {
    const rows = [
        { providerKind: 'faction', providerId: 'f1', provider: { name: 'Guild' }, faction: { id: 'f1', name: 'Guild' }, status: 'available', cooldown: '1 day', favor: { id: 'f-favor', name: 'Advice', shortDescription: 'Guidance', effect: { type: 'narrative' } } },
        { providerKind: 'individual', providerId: 'npc1', provider: { name: 'Ada' }, status: 'available', cooldown: '1 day', favor: { id: 'i-favor', name: 'Refill', shortDescription: 'Charge an item', effect: { type: 'refill-item', params: { mode: 'full' } } } }
    ];
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/player/favors') { await route.fulfill({ json: { success: true, favors: rows } }); return true; }
        if (url.pathname === '/api/favors/individual/npc1/i-favor/targets') { await route.fulfill({ json: { success: true, targets: [{ itemId: 'item_1', name: 'Wand', chargePool: { amount: 1, capacity: 5, unit: 'charges' } }, { itemId: 'item_2', name: 'Full wand', eligible: false, chargePool: { amount: 5, capacity: 5, unit: 'charges' } }] } }); return true; }
        return false;
    });
    await page.evaluate(() => window.AIRPG_FACTION_FAVORS.openMenu());
    await expect(page.getByText('Guild · Faction')).toBeVisible(); await expect(page.getByText('Ada · Individual')).toBeVisible();
    await page.getByRole('button', { name: 'Use Refill' }).click();
    await expect(page.locator('#favorUseItemGroup')).toBeVisible();
    const input = page.locator('#favorUseItem input'); await input.click();
    await expect(page.locator('#favorUseItem option[value="Wand · item_1 · 1 / 5 charges"]')).toHaveCount(1);
    await expect(page.getByText(/Full wand · item_2/)).toHaveCount(0);
    await page.locator('#favorUseItem select').selectOption('Wand · item_1 · 1 / 5 charges');
    await expect(page.locator('#favorUseItemDetails')).toContainText('Refill to 5 charges');
});

test('native technique candidate and managed upgrade prepare through the quest editor', async ({ page }) => {
    const prepared = [];
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/techniques') { await route.fulfill({ json: { success: true, disciplines: [{ id: 'disc_1', name: 'Focus' }], techniques: [], catalog: [], formulaVariables: [] } }); return true; }
        if (url.pathname === '/api/quests/reward-benefit-options') { await route.fulfill({ json: { success: true, techniques: [{ id: 'tech_1', name: 'Spark', known: true, upgrade: { steps: [{ id: 'step_1', label: 'Improve' }], effects: [{ id: 'effect_1', name: 'Damage' }], costs: [] } }] } }); return true; }
        if (url.pathname === '/api/quests/reward-benefits/prepare') { const body = route.request().postDataJSON(); prepared.push(body); await route.fulfill({ json: { success: true, benefit: { ...body, id: `reward_${prepared.length}` }, preview: { ...body, id: `reward_${prepared.length}` } } }); return true; }
        return false;
    });
    await page.evaluate(() => { const modal = document.querySelector('#questEditModal'); window.AIRPG_MODAL_STACK.setVisible(modal, true); const root = document.querySelector('#questEditForm').appendChild(Object.assign(document.createElement('div'), { id: 'techniqueFixture' })); const owner = new window.AIRPG_WIDGETS.ReaderRows(root); window.QuestRewardEditor.addBenefitRow(owner, 'technique-learn', {}, {}); window.QuestRewardEditor.addBenefitRow(owner, 'technique-upgrade', {}, {}); });
    const learn = page.locator('#techniqueFixture .quest-edit-reward-row').first();
    await learn.getByLabel('Learning source').selectOption('novel');
    await expect(learn.getByLabel('Parent discipline').locator('option[value="disc_1"]')).toHaveCount(1);
    await learn.getByLabel('Technique name').fill('Gleam'); await learn.getByLabel('Technique description').fill('A brief light'); await learn.getByLabel('Semantic identity').fill('gleam');
    await learn.getByLabel('Parent discipline').selectOption('disc_1'); await learn.getByLabel('Story source / authoring reason').fill('Learned from Ada');
    await learn.getByRole('button', { name: 'Prepare reward preview' }).click(); await expect.poll(() => prepared.length).toBe(1);
    expect(prepared[0]).toMatchObject({ type: 'technique-learn', candidate: { name: 'Gleam', semanticKey: 'gleam', disciplineId: 'disc_1', provenance: { kind: 'story', reason: 'Learned from Ada' }, revisions: [{ revision: 1 }] } });
    const upgrade = page.locator('#techniqueFixture .quest-edit-reward-row').nth(1);
    await expect(upgrade.getByLabel('Technique').locator('option[value="tech_1"]')).toHaveCount(1); await upgrade.getByLabel('Technique').selectOption('tech_1');
    await upgrade.getByLabel('Saved policy step').selectOption('step_1'); await upgrade.getByLabel('Effect component').selectOption('effect_1');
    await upgrade.getByRole('button', { name: 'Prepare reward preview' }).click(); await expect.poll(() => prepared.length).toBe(2);
    expect(prepared[1]).toMatchObject({ type: 'technique-upgrade', targetId: 'tech_1', improvement: { stepId: 'step_1', effectId: 'effect_1' } });
});

test('character overview shows direct property and individual favor definitions', async ({ page }) => {
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/techniques') { await route.fulfill({ json: { success: true, disciplines: [], techniques: [], catalog: [], formulaVariables: [], actorId: url.searchParams.get('actor') } }); return true; }
        if (url.pathname === '/api/characters/npc1/owned-properties') { await route.fulfill({ json: { success: true, properties: [{ id: 'l1', kind: 'location', name: 'Workshop' }, { id: 'r1', kind: 'region', name: 'North', isStub: true }] } }); return true; }
        if (url.pathname === '/api/favors/individual/npc1') { await route.fulfill({ json: { success: true, favors: [{ id: 'favor_1', name: 'Repairs', shortDescription: 'Repair equipment', cooldownMinutes: 60, presence: 'required', effect: { type: 'narrative' } }] } }); return true; }
        return false;
    });
    await page.evaluate(() => window.showNpcViewModal({ id: 'npc1', name: 'Ada', attributeInfo: {} }));
    const property = page.locator('#npcViewOwnedPropertySection'); await expect(property).toContainText('Location: Workshop · l1'); await expect(property).toContainText('Region: North · r1 · Stub');
    const favors = page.locator('#npcViewIndividualFavorsSection'); await favors.getByText('Individual favors', { exact: true }).click(); await expect(favors).toContainText('Repairs'); await expect(favors).toContainText('60 minute cooldown');
    await favors.getByRole('button', { name: 'Edit favor definitions' }).click(); await expect(favors.getByRole('button', { name: 'Save favor definitions' })).toBeVisible();
});

test('map ownership tooltip shows direct and contextual owner without private history', async ({ page }) => {
    await shell(page, async () => false);
    const result = await page.evaluate(() => {
        const handlers = new Map(); let cleanup; let shown; let hidden = false;
        const cy = { on: (event, _selector, fn) => handlers.set(event, fn), off: event => handlers.delete(event) };
        const host = { own: fn => { cleanup = fn; } };
        const previous = window.floatingTooltipController;
        window.floatingTooltipController = { show: text => { shown = text; }, move() {}, hide: () => { hidden = true; } };
        const direct = { ownerCharacterId: 'p1', ownerDisplay: { name: 'Ada' }, history: [{ reason: 'private ownership reason' }] };
        const region = { ownerCharacterId: 'p2', ownerDisplay: { name: 'Bob' }, history: [{ reason: 'secret region reason' }] };
        window.CharacterPropertyUi.bindMapOwnership(cy, host);
        handlers.get('mouseover')({ target: { data: () => ({ name: 'Workshop', characterOwnership: direct, regionCharacterOwnership: region }) }, originalEvent: {} });
        const label = window.CharacterPropertyUi.mapLabel('Workshop', direct); cleanup(); window.floatingTooltipController = previous;
        return { shown, label, hidden, listeners: handlers.size };
    });
    expect(result.shown).toContain('Direct character owner: Ada · p1'); expect(result.shown).toContain('Containing region owner (context only): Bob · p2');
    expect(result.shown).not.toContain('private'); expect(result.shown).not.toContain('secret'); expect(result.label).toBe('Workshop\nOwner: Ada');
    expect(result.hidden).toBe(true); expect(result.listeners).toBe(0);
});

test('location delete inspects direct owner and requires confirmation before sending override', async ({ page }) => {
    const deletes = []; let owner = { ownerCharacterId: 'p1', ownerIdentity: { name: 'Ada' } };
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/locations/l1' && route.request().method() === 'GET') { await route.fulfill({ json: { success: true, location: { id: 'l1', name: 'Workshop', regionCharacterOwnership: { ownerCharacterId: 'p2', ownerIdentity: { name: 'Bob' } } } } }); return true; }
        if (url.pathname === '/api/character-ownership/location/l1') { await route.fulfill({ json: { success: true, ownership: owner } }); return true; }
        if (url.pathname === '/api/locations/l1' && route.request().method() === 'DELETE') { deletes.push(route.request().postDataJSON()); await route.fulfill({ json: { success: true } }); return true; }
        return false;
    });
    await page.evaluate(() => { window.loadRegionMap = async () => {}; window.loadWorldMap = async () => {}; });
    async function open() { await page.evaluate(() => window.openLocationContextMenuForLocationId('l1', { useFloatingMenu: true, anchorPoint: { x: 200, y: 200 } })); }
    let message = ''; page.once('dialog', async dialog => { message = dialog.message(); await dialog.dismiss(); });
    await open(); await page.locator('#mapLocationMenuDeleteButton').click();
    await expect.poll(() => message).toContain('Direct owner: Ada · p1'); expect(message).not.toContain('Bob'); expect(deletes).toHaveLength(0);
    page.once('dialog', dialog => dialog.accept()); await open(); await page.locator('#mapLocationMenuDeleteButton').click();
    await expect.poll(() => deletes.length).toBe(1); expect(deletes[0]).toEqual({ confirmOwnedDestruction: true });
    owner = { ownerCharacterId: null }; page.once('dialog', dialog => dialog.accept()); await open(); await page.locator('#mapLocationMenuDeleteButton').click();
    await expect.poll(() => deletes.length).toBe(2); expect(deletes[1]).toEqual({});
});

test('stub deletion confirms both canonical owners once and sends override only on confirmation', async ({ page }) => {
    const deletes = []; let owned = true;
    const ada = { ownerCharacterId: 'p1', ownerIdentity: { name: 'Ada' } }, bob = { ownerCharacterId: 'p2', ownerIdentity: { name: 'Bob' } };
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/map/region') { await route.fulfill({ json: { success: true, region: { regionId: 'r0', regionName: 'Home', currentLocationId: 'l0', locations: [{ id: 'l0', name: 'Home', exits: [] }, { id: 'stub1', name: 'Doorway', isStub: true, exits: [] }] } } }); return true; }
        if (url.pathname === '/api/stubs/stub1' && route.request().method() === 'GET') { await route.fulfill({ json: { success: true, stub: { id: 'stub1', targetRegionId: 'r1', npcs: [] } } }); return true; }
        if (url.pathname === '/api/character-ownership/options') { await route.fulfill({ json: { success: true, properties: [{ kind: 'location', id: 'stub1', owner: owned ? ada : {} }, { kind: 'region', id: 'r1', name: 'North', isStub: true, owner: owned ? bob : {} }] } }); return true; }
        if (url.pathname === '/api/stubs/stub1' && route.request().method() === 'DELETE') { deletes.push(route.request().postDataJSON()); await route.fulfill({ json: { success: true } }); return true; }
        return false;
    });
    await page.locator('#tab-map-tab').click();
    async function open() {
        await page.evaluate(() => window.loadRegionMap('r0'));
        await expect.poll(() => page.evaluate(() => Boolean(cyInstance?.getElementById('stub1')?.length))).toBe(true);
        await page.evaluate(() => { const container = document.querySelector('#mapContainer'), node = cyInstance.getElementById('stub1'); cyInstance.nodes().stop(); cyInstance.getElementById('l0').position({ x: 0, y: 0 }); node.position({ x: 200, y: 0 }); cyInstance.fit(); const p = node.renderedPosition(), rect = container.getBoundingClientRect(); container.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + p.x, clientY: rect.top + p.y })); });
        await expect(page.getByText('Delete stub', { exact: true })).toBeVisible();
    }
    let prompt = ''; page.once('dialog', async dialog => { prompt = dialog.message(); await dialog.dismiss(); }); await open(); await page.getByText('Delete stub', { exact: true }).click();
    await expect.poll(() => prompt).toContain('Stub location direct owner: Ada · p1'); expect(prompt).toContain('Pending region North · r1 direct owner: Bob · p2'); expect(deletes).toHaveLength(0);
    page.once('dialog', dialog => dialog.accept()); await open(); await page.getByText('Delete stub', { exact: true }).click(); await expect.poll(() => deletes.length).toBe(1); expect(deletes[0].confirmOwnedDestruction).toBe(true);
    owned = false; page.once('dialog', dialog => dialog.accept()); await open(); await page.getByText('Delete stub', { exact: true }).click(); await expect.poll(() => deletes.length).toBe(2); expect(deletes[1]).not.toHaveProperty('confirmOwnedDestruction');
});

test('native quest modal reward appearance', async ({ page }) => {
    await shell(page, async (route, url) => {
        if (url.pathname === '/api/quests/reward-benefit-options') { await route.fulfill({ json: { success: true, recipients: [{ id: 'p1', name: 'Ada' }], properties: [{ id: 'l1', name: 'Workshop', kind: 'location' }], techniques: [] } }); return true; }
        if (url.pathname === '/api/techniques') { await route.fulfill({ json: { success: true, disciplines: [], techniques: [], catalog: [], formulaVariables: [], actorId: url.searchParams.get('actor') } }); return true; }
        return false;
    });
    await page.locator('#tab-quests-tab').click();
    await page.evaluate(() => window.renderQuestPanel([{ id: 'q1', name: 'Workshop promise', description: 'Help Ada', objectives: [], rewardBenefits: [], rewardLargeItems: [] }], []));
    await page.locator('.quest-card').filter({ hasText: 'Workshop promise' }).locator('.quest-edit-button').click();
    await page.locator('[data-add-quest-benefit="property"]').click(); await page.locator('#questEditAddLargeItem').click();
    const modal = page.locator('#questEditModal'); await expect(modal).toBeVisible();
    await page.locator('#questEditRewardBenefitsRows').scrollIntoViewIfNeeded();
    const metrics = await modal.evaluate(el => {
        const selectors = ['.quest-edit-reward-row--typed strong', '.quest-reward-fields .help-text', '.quest-reward-fields label', '.quest-reward-fields input', '.quest-reward-fields select', '.quest-edit-reward-row--typed > .help-text'];
        return selectors.map(selector => { const node = el.querySelector(selector); if (!node) return { selector, missing: true }; const style = getComputedStyle(node); const parent = getComputedStyle(node.parentElement); const rect = node.getBoundingClientRect(), body = el.getBoundingClientRect(); return { selector, text: node.textContent.trim().slice(0, 100), color: style.color, background: style.backgroundColor, parentBackground: parent.backgroundColor, overflowX: node.scrollWidth > node.clientWidth, modalBounds: { left: body.left, right: body.right }, bounds: { left: rect.left, right: rect.right } }; });
    });
    fs.writeFileSync(path.join(root, 'tmp/quest-native-reward-metrics.json'), JSON.stringify(metrics, null, 2));
    await modal.screenshot({ path: path.join(root, 'tmp/quest-native-reward-modal.png') });
    await page.locator('[data-add-quest-benefit="technique-learn"]').click();
    const technique = page.locator('#questEditRewardBenefitsRows .quest-edit-reward-row').last();
    await technique.getByLabel('Learning source').selectOption('novel');
    await expect(technique.locator('.techniques-editor-section fieldset').first()).toBeVisible();
    await technique.locator('.techniques-editor-section fieldset').first().scrollIntoViewIfNeeded();
    const mechanics = await technique.locator('div.techniques-editor-section').first().evaluate(el => [...el.querySelectorAll('legend, .help-text')].map(node => ({ text: node.textContent.trim().slice(0, 80), color: getComputedStyle(node).color, background: getComputedStyle(node.parentElement).backgroundColor, overflowX: node.scrollWidth > node.clientWidth })));
    fs.writeFileSync(path.join(root, 'tmp/quest-native-technique-metrics.json'), JSON.stringify(mechanics, null, 2));
    await modal.screenshot({ path: path.join(root, 'tmp/quest-native-technique-modal.png') });
});
