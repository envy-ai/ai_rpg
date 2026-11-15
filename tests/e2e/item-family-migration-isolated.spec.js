'use strict';
const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { test, expect } = require('@playwright/test');
const ROOT = path.resolve(__dirname, '../..');
const ORIGIN = 'http://127.0.0.1:4199';
const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(path.join(ROOT, 'views')), { autoescape: true });
const rarities = [{ key: 'common', label: 'Common', prevalence: 100 }];
function draft(id = 'review_1', fingerprint = 'source_1') {
    const member = (id, imageId, holder) => ({ thingId: id, locked: false, holder, eligibleForPhysicalMerge: true,
        thing: { id, name: 'Old Lantern', description: `Original ${id} lantern.`, thingType: 'item', rarity: 'common', level: 2, count: 1, imageId, holder, attributeBonuses: [{ attribute: 'strength', bonus: id.endsWith('_a') ? 1 : 2 }] } });
    return { id, sourceFingerprint: fingerprint, readyToCommit: false, groups: [{ groupId: 'cohort_1', originalName: 'Old Lantern', level: 2, rarity: 'common', keeperThingId: '', allLocked: false, requiresKeeperChoice: true,
        members: [member('lantern_a', 'art_a', { type: 'player', id: 'player_1' }), member('lantern_b', 'art_b', { type: 'container', id: 'chest_1' })] }], artConflicts: [] };
}
async function setup(page, { stale = false, required = true, auditError = null, savedDraft = null, skippedItems = [] } = {}) {
    const state = { draft: savedDraft || draft(), requests: [], errors: [], stale, required, auditError, failChoice: false, failBatch: null };
    page.on('pageerror', error => state.errors.push(error.stack || error.message));
    await page.addInitScript(() => { window.WebSocket = class extends EventTarget { constructor() { super(); this.readyState = 1; } send() {} close() {} }; });
    await page.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== ORIGIN) return route.abort();
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: env.render('index.njk', { title: 'Migration fixture', currentPage: 'chat', characterPortraitWidth: 3, characterPortraitHeight: 4, clientMessageHistory: { maxMessages: 100, pruneTo: 80 }, currentSetting: {}, gameLoaded: true, availableSkills: [], thingImageBadges: [], thingContextActions: [], thingEditFields: [], playerEditFields: [], rarityDefinitions: rarities, needBarDefinitions: [], pointPoolFormulas: {}, itemFamilyCapabilities: { familySchemaVersion: 3, migrationReview: true, aggregateTransfer: true } }) });
        if (url.pathname.startsWith('/api/')) {
            const body = req.postData() ? req.postDataJSON() : undefined;
            state.requests.push({ method: req.method(), path: url.pathname, body });
            if (url.pathname === '/api/item-families/migration') return state.auditError
                ? route.fulfill({ status: 400, json: { success: false, ...state.auditError } })
                : route.fulfill({ json: { success: true, required: state.required, draft: state.required ? state.draft : null, skippedItems } });
            if (url.pathname === '/api/item-families/migration/draft') {
                if (req.method() === 'DELETE') { state.draft = null; state.stale = false; return route.fulfill({ json: { success: true } }); }
                if (state.stale) return route.fulfill({ status: 409, json: { success: false, error: 'Saved review is stale; source changed.' } });
                if (!state.draft) state.draft = draft('review_2', 'source_2');
                return route.fulfill({ json: { success: true, draft: state.draft } });
            }
            if (url.pathname.endsWith('/draft/choices')) {
                if (state.failBatch) { const code = state.failBatch; state.failBatch = null; return route.fulfill({ status: 409, json: { success: false, code, error: 'The choice batch could not be saved.', field: 'draft.sourceFingerprint', fix: 'Refresh the review.' } }); }
                if (body.draftId !== state.draft.id || body.sourceFingerprint !== state.draft.sourceFingerprint) return route.fulfill({ status: 409, json: { success: false, code: 'ITEM_MIGRATION_STALE_DRAFT', error: 'The draft changed.' } });
                for (const update of body.locks || []) { const group = state.draft.groups.find(value => value.members.some(member => member.thingId === update.thingId)); const member = group.members.find(value => value.thingId === update.thingId); member.locked = update.locked; if (update.locked && group.keeperThingId === update.thingId) group.keeperThingId = null; }
                for (const update of body.keepers || []) state.draft.groups.find(group => group.groupId === update.groupId).keeperThingId = update.keeperThingId;
                for (const update of body.art || []) state.draft.artConflicts.find(conflict => conflict.familyName === update.familyName && conflict.rarity === update.rarity).selectedImageId = update.imageId;
                return route.fulfill({ json: { success: true, draft: state.draft } });
            }
            if (url.pathname.includes('/draft/groups/')) {
                if (state.failChoice) { state.failChoice = false; return route.fulfill({ status: 400, json: { success: false, error: 'Could not save choice.' } }); }
                const group = state.draft.groups.find(value => value.groupId === decodeURIComponent(url.pathname.split('/').at(-1)));
                group.keeperThingId = body.keeperThingId; return route.fulfill({ json: { success: true, draft: state.draft } });
            }
            if (url.pathname.includes('/draft/locks/')) { const id = decodeURIComponent(url.pathname.split('/').at(-1)); const group = state.draft.groups[0]; group.members.find(m => m.thingId === id).locked = body.locked; if (body.locked && group.keeperThingId === id) group.keeperThingId = ''; return route.fulfill({ json: { success: true, draft: state.draft } }); }
            if (url.pathname.endsWith('/draft/names')) { const group = state.draft.groups[0]; group.members.find(m => m.locked).proposedName = 'Old Lantern, L2, Common v2'; state.draft.readyToCommit = true; state.draft.artConflicts = [{ familyName: 'Old Lantern', rarity: 'common', selectedImageId: null, choices: [{ imageId: 'art_a', thing: group.members[0].thing }, { imageId: 'art_b', thing: group.members[1].thing }] }]; return route.fulfill({ json: { success: true, draft: state.draft } }); }
            if (url.pathname.endsWith('/draft/art')) { state.draft.artConflicts[0].selectedImageId = body.imageId; return route.fulfill({ json: { success: true, draft: state.draft } }); }
            if (url.pathname.endsWith('/draft/commit')) return route.fulfill({ json: { success: true, receipt: state.commitReceipt || { applied: true } } });
            if (url.pathname === '/api/item-catalogue') return route.fulfill({ json: { success: true, definitions: [], families: [], rarityDefinitions: rarities } });
            if (url.pathname === '/api/player/ability-selection') return route.fulfill({ json: { success: true, abilitySelection: { pending: false } } });
            return route.fulfill({ json: { success: true, attributes: {}, history: [], player: { quests: [], completedQuests: [] }, routeKnowledge: [] } });
        }
        const root = path.join(ROOT, url.pathname.startsWith('/assets/') ? 'assets' : 'public');
        const rel = url.pathname.startsWith('/assets/') ? url.pathname.slice(7) : url.pathname;
        const file = path.resolve(root, `.${decodeURIComponent(rel)}`);
        if (file.startsWith(`${root}${path.sep}`) && fs.existsSync(file) && fs.statSync(file).isFile()) {
            const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
            return route.fulfill({ contentType: types[path.extname(file)] || 'application/octet-stream', body: fs.readFileSync(file) });
        }
        return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(`${ORIGIN}/`, { waitUntil: 'domcontentloaded' });
    return state;
}
const modal = page => page.locator('#thingStackCombinerModal');
const card = (page, id) => modal(page).locator(`#thingStackCombinerCards .thing-stack-combiner-card[data-thing-id="${id}"]`);
async function menuAction(page, id, action) {
    if (action === 'Unlock') await card(page, id).getByRole('button', { name: 'Unlock Old Lantern' }).click();
    else await card(page, id).click({ button: 'right' });
    await page.locator('.entity-context-menu--floating.is-open').getByRole('button', { name: action, exact: true }).click();
}

test('native review stages keeper and lock, then artwork and names require explicit batched actions', async ({ page }) => {
    const state = await setup(page); const next = page.locator('#thingStackCombinerNextBtn');
    await expect(modal(page)).toBeVisible(); await expect(next).toBeDisabled();
    await card(page, 'lantern_a').click();
    await menuAction(page, 'lantern_a', 'Lock');
    await expect(card(page, 'lantern_a')).toHaveAttribute('aria-pressed', 'false');
    await expect(card(page, 'lantern_a')).toHaveAttribute('aria-description', /Keeper selection is unavailable/);
    await menuAction(page, 'lantern_a', 'Unlock');
    await menuAction(page, 'lantern_a', 'Lock');
    await card(page, 'lantern_b').click();
    expect(state.requests.filter(r => /\/draft\/(?:choices|groups|locks|art)/.test(r.path))).toHaveLength(0);
    await next.click();
    await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/choices')).length).toBe(1);
    const first = state.requests.find(r => r.path.endsWith('/draft/choices')).body;
    expect(first.keepers).toContainEqual({ groupId: 'cohort_1', keeperThingId: 'lantern_b' });
    expect(first.locks).toContainEqual({ thingId: 'lantern_a', locked: true });
    await expect(next).toHaveText('Prepare Names & Review');
    await next.click();
    await expect(modal(page).locator('.thing-family-migration__art-group')).toHaveCount(1);
    expect(state.requests.filter(r => r.path.endsWith('/draft/commit'))).toHaveLength(0);
    await modal(page).locator('.thing-family-migration__art-group .thing-stack-combiner-card').first().click();
    expect(state.requests.filter(r => r.path.endsWith('/draft/choices'))).toHaveLength(1);
    await next.click();
    await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/choices')).length).toBe(2);
    await expect(page.locator('#thingStackCombinerProgress')).toContainText('Final review');
    await expect(modal(page)).toContainText('Old Lantern, L2, Common v2');
    expect(state.requests.filter(r => r.path.endsWith('/draft/commit'))).toHaveLength(0);
    await page.locator('#thingStackCombinerBackBtn').click();
    await modal(page).locator('details summary').click();
    await expect(modal(page).locator('.thing-family-migration__art-group')).toContainText('Artwork choice saved.');
    await modal(page).getByRole('button', { name: 'Change artwork' }).click();
    await modal(page).locator('.thing-family-migration__art-group .thing-stack-combiner-card').last().click();
    expect(state.requests.filter(r => r.path.endsWith('/draft/choices'))).toHaveLength(2);
    await next.click();
    await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/choices')).length).toBe(3);
    expect(state.draft.artConflicts[0].selectedImageId).toBe('art_b');
    await expect(next).toHaveText('Apply Reviewed Migration');
    await next.click(); await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/commit')).length).toBe(1);
    expect(state.errors).toEqual([]);
});

test('mobile review keeps locally staged cards and final artwork reachable', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    const state = await setup(page, { savedDraft: sparseBatchDraft() });
    await expect(modal(page).locator('.thing-family-migration__group')).toHaveCount(3);
    await card(page, 'sparse_2_0').click(); await card(page, 'sparse_202_0').click(); await card(page, 'sparse_546_0').click();
    expect(state.requests.filter(r => r.path.endsWith('/draft/choices'))).toHaveLength(0);
    await page.screenshot({ path: 'tmp/item-family-migration-mobile.png' });
    await page.locator('#thingStackCombinerNextBtn').click();
    const pending = modal(page).locator('.thing-family-migration__art-group').filter({ hasText: 'Design 43' }).locator('.thing-stack-combiner-card').first();
    await pending.scrollIntoViewIfNeeded(); await expect(pending).toBeInViewport();
    await pending.click();
    expect(state.requests.filter(r => r.path.endsWith('/draft/choices'))).toHaveLength(1);
    expect(state.errors).toEqual([]);
});

test('stale saved review retains usable controls until explicit native discard confirmation', async ({ page }) => {
    const state = await setup(page, { stale: true });
    await expect(modal(page)).toBeVisible();
    await expect(card(page, 'lantern_a')).toHaveAttribute('aria-disabled', 'false');
    await expect(page.locator('#thingStackCombinerNextBtn')).toBeDisabled();
    await page.getByRole('dialog', { name: 'Operation stopped' }).getByRole('button', { name: 'Close' }).click();
    await page.locator('#thingStackCombinerDiscardBtn').click();
    const confirm = page.locator('dialog.thing-family-discard-confirm');
    await expect(confirm).toBeVisible();
    await expect(confirm.getByRole('button', { name: 'Keep Review' })).toBeFocused();
    await confirm.getByRole('button', { name: 'Keep Review' }).click();
    expect(state.requests.filter(r => r.method === 'DELETE')).toHaveLength(0);
    await page.locator('#thingStackCombinerDiscardBtn').click();
    await confirm.getByRole('button', { name: 'Discard & Start New' }).click();
    await expect.poll(() => state.requests.filter(r => r.method === 'DELETE').length).toBe(1);
    const deleted = state.requests.find(r => r.method === 'DELETE');
    expect(deleted.body).toEqual({ draftId: 'review_1', sourceFingerprint: 'source_1' });
    await expect.poll(() => state.draft?.id).toBe('review_2');
    await expect(modal(page)).toBeVisible();
    expect(state.requests.filter(r => r.path.endsWith('/draft/commit'))).toHaveLength(0);
    expect(state.errors).toEqual([]);
});

test('ordinary native stack combiner still renders cards and selection controls', async ({ page }) => {
    const state = await setup(page);
    await expect(modal(page)).toBeVisible();
    await page.locator('#thingStackCombinerCloseBtn').click();
    await expect(modal(page)).toBeHidden();
    await page.evaluate(() => {
        const item = id => ({ id, name: 'Ordinary Lantern', description: 'A lantern.', thingType: 'item', rarity: 'common', level: 2, count: 1, imageId: 'fixture-art' });
        openThingStackCombinerModal({ groups: [{ items: [item('one'), item('two')], itemIds: ['one', 'two'], reason: 'Choose a stack.' }, { items: [item('three'), item('four')], itemIds: ['three', 'four'], reason: 'Choose another.' }] });
    });
    await expect(modal(page)).toBeVisible();
    const cards = modal(page).locator('#thingStackCombinerCards .thing-stack-combiner-card');
    await expect(cards).toHaveCount(2);
    await cards.first().click();
    await expect(cards.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#thingStackCombinerClearBtn')).toBeVisible();
    await page.locator('#thingStackCombinerClearBtn').click();
    await expect(cards.first()).toHaveAttribute('aria-pressed', 'false');
    await cards.first().click(); await page.locator('#thingStackCombinerNextBtn').click();
    await expect(page.locator('#thingStackCombinerProgress')).toContainText('2 of 2');
    await expect(page.locator('#thingStackCombinerBackBtn')).toBeVisible();
    await page.locator('#thingStackCombinerBackBtn').click();
    await expect(page.locator('#thingStackCombinerProgress')).toContainText('1 of 2');
    expect(state.requests.filter(r => r.path.endsWith('/draft/choices'))).toHaveLength(0);
    expect(state.errors).toEqual([]);
});

test('initial audit failure displays the server message, field, repair and stack without mutating the draft', async ({ page }) => {
    const state = await setup(page, { auditError: { error: 'Unknown saved rarity Bronze.', field: 'things.lantern.rarity', fix: 'Select a configured rarity.', stack: 'MigrationAuditError: native stack\n    at audit (server.js:223:17)' } });
    const dialog = page.getByRole('dialog', { name: 'Operation stopped' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Unknown saved rarity Bronze.');
    await expect(dialog).toContainText('things.lantern.rarity');
    await expect(dialog).toContainText('Select a configured rarity.');
    await expect(dialog).toContainText('at audit (server.js:223:17)');
    expect(state.requests.filter(request => request.path.includes('/migration/draft'))).toHaveLength(0);
    expect(state.errors).toEqual([]);
});

function multiCohortDraft() {
    const result = draft();
    result.groups = Array.from({ length: 6 }, (_, index) => {
        const group = structuredClone(draft().groups[0]);
        group.groupId = `cohort_${index + 1}`;
        group.originalName = `Design ${index + 1}`;
        group.members.forEach((member, memberIndex) => {
            member.thingId = `group_${index + 1}_${memberIndex}`;
            member.thing.id = member.thingId;
            member.thing.name = group.originalName;
        });
        group.keeperThingId = [0, 1, 3].includes(index) ? group.members[0].thingId : '';
        if (index === 0) { group.requiresKeeperChoice = false; group.automaticDisposition = 'preserve'; group.keeperThingId = ''; }
        if (index === 2) group.issues = [{ field: 'things.group_3_0.rawTemplate', message: 'The original unscaled template is unknown.', fix: 'Choose a proven keeper or lock this record.' }];
        if (index === 5) { group.allLocked = true; group.members.forEach(member => { member.locked = true; }); }
        return group;
    });
    result.artConflicts = [{ familyName: 'Design 1', rarity: 'common', selectedImageId: 'art_a', choices: result.groups[0].members.map(member => ({ imageId: member.thing.imageId, thing: member.thing })) }];
    return result;
}

test('closing a working review retains local choices and reopening does not send them', async ({ page }) => {
    const state = await setup(page, { savedDraft: sparseBatchDraft() });
    await expect(modal(page).locator('.thing-family-migration__group')).toHaveCount(3);
    await card(page, 'sparse_2_0').click();
    await page.locator('#thingStackCombinerCloseBtn').click(); await expect(modal(page)).toBeHidden();
    await page.evaluate(() => window.AIRPG_ITEM_FAMILY_MIGRATION.open());
    await expect(modal(page)).toBeVisible();
    await expect(card(page, 'sparse_2_0')).toHaveAttribute('aria-pressed', 'true');
    expect(state.requests.filter(r => r.path.endsWith('/draft/choices'))).toHaveLength(0);
    expect(state.errors).toEqual([]);
});

test('a fully reviewed ready draft opens for explicit Apply without automatically committing', async ({ page }) => {
    const savedDraft = multiCohortDraft();
    for (const group of savedDraft.groups) if (!group.allLocked && !group.keeperThingId) group.keeperThingId = group.members[0].thingId;
    savedDraft.readyToCommit = true;
    const state = await setup(page, { savedDraft });
    await expect(modal(page)).toBeVisible();
    await expect(page.locator('#thingStackCombinerNextBtn')).toHaveText('Apply Reviewed Migration');
    await page.locator('#thingStackCombinerBackBtn').click();
    await modal(page).locator('details summary').click();
    await expect(modal(page).locator('.thing-family-migration__art-group')).toContainText('Artwork choice saved.');
    await expect(modal(page).locator('.thing-family-migration__art-group .thing-stack-combiner-card')).toHaveCount(0);
    await modal(page).getByRole('button', { name: 'Change artwork' }).click();
    await expect(modal(page).locator('.thing-family-migration__art-group .thing-stack-combiner-card')).toHaveCount(2);
    await modal(page).getByRole('button', { name: 'Keep saved artwork' }).click();
    await expect(modal(page).locator('.thing-family-migration__art-group .thing-stack-combiner-card')).toHaveCount(0);
    expect(state.requests.filter(r => /\/draft\/(?:names|commit)$/.test(r.path))).toHaveLength(0);
    expect(state.errors).toEqual([]);
});

function sparseBatchDraft() {
    const result = draft();
    const artIndices = [20, 41, 21, 42, 22, 43, ...Array.from({ length: 18 }, (_, index) => index + 23)];
    const pendingArt = new Set([41, 42, 43]);
    result.groups = Array.from({ length: 547 }, (_, index) => {
        const id = `sparse_${index}`, name = `Design ${index}`;
        const member = (n, bonus) => ({ thingId: `${id}_${n}`, locked: false, eligibleForPhysicalMerge: true,
            holder: { type: 'player', id: 'player_1' }, thing: { id: `${id}_${n}`, name, description: `Design ${bonus}`, thingType: 'item', rarity: 'common', level: 2, count: 1, imageId: `${id}_art_${n}`, attributeBonuses: [{ attribute: 'strength', bonus }] } });
        const conflict = [2, 202, 546].includes(index);
        const artOnly = artIndices.includes(index);
        return { groupId: id, originalName: name, rarity: 'common', level: 2, keeperThingId: null, allLocked: false, requiresKeeperChoice: conflict,
            automaticDisposition: conflict ? null : 'preserve', members: conflict ? [member(0, 1), member(1, 2)] : artOnly ? [member(0, 1), member(1, 1)] : [member(0, 1)] };
    });
    result.artConflicts = artIndices.map(index => ({ familyName: `Design ${index}`, rarity: 'common', selectedImageId: pendingArt.has(index) ? null : `sparse_${index}_art_0`,
        choices: result.groups[index].members.map(member => ({ imageId: member.thing.imageId, thing: member.thing })) }));
    result.artSelections = artIndices.filter(index => !pendingArt.has(index)).map(index => ({ familyName: `Design ${index}`, rarity: 'common', imageId: `sparse_${index}_art_0` }));
    return result;
}

test('all sparse conflicts and unresolved artwork are selected locally then saved in one batch per page', async ({ page }) => {
    const state = await setup(page, { savedDraft: sparseBatchDraft() });
    await expect(modal(page)).toBeVisible();
    const groups = modal(page).locator('.thing-family-migration__group');
    await expect(groups).toHaveCount(3);
    await expect(page.locator('#thingStackCombinerStatus')).not.toContainText('Opening saved migration review');
    await expect(page.locator('#thingStackCombinerProgress')).toContainText('3 items left');
    for (const id of ['sparse_2', 'sparse_202', 'sparse_546']) await expect(modal(page).locator(`.thing-family-migration__group[data-group-id="${id}"]`)).toHaveCount(1);
    await page.screenshot({ path: 'tmp/item-family-batch-conflicts.png' });
    await card(page, 'sparse_2_0').hover();
    await expect(page.locator('#inventoryTooltip')).toBeVisible();
    await expect(page.locator('#inventoryTooltip')).toContainText('Design 1');
    await page.mouse.move(10, 10);
    await card(page, 'sparse_2_0').focus(); await page.keyboard.press('Enter');
    await card(page, 'sparse_202_1').click({ button: 'right' });
    await page.locator('.entity-context-menu--floating.is-open').getByRole('button', { name: 'Lock', exact: true }).click();
    await expect(card(page, 'sparse_202_1')).toContainText('Locked');
    for (const id of ['sparse_202_0', 'sparse_546_0']) await card(page, id).click();
    await expect(page.locator('#thingStackCombinerProgress')).toContainText('0 items left');
    expect(state.requests.filter(r => /\/draft\/(?:choices|groups|locks|art)/.test(r.path))).toHaveLength(0);
    await page.locator('#thingStackCombinerNextBtn').click();
    await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/choices')).length).toBe(1);
    const first = state.requests.filter(r => r.path.endsWith('/draft/choices'))[0].body;
    expect(first.draftId).toBe('review_1'); expect(first.sourceFingerprint).toBe('source_1');
    expect(first.keepers).toHaveLength(3); expect(first.keepers.map(row => row.keeperThingId).sort()).toEqual(['sparse_202_0', 'sparse_2_0', 'sparse_546_0'].sort());
    expect(first.locks).toContainEqual({ thingId: 'sparse_202_1', locked: true });
    expect(first.draft).toBeUndefined();
    const artGroups = page.locator('#thingStackCombinerCards > .thing-family-migration__art-group');
    await expect(artGroups).toHaveCount(3);
    const savedDetails = page.locator('#thingStackCombinerCards > details');
    await expect(savedDetails.locator('summary')).toContainText('21 saved artwork choices');
    await expect(savedDetails).not.toHaveAttribute('open');
    await page.screenshot({ path: 'tmp/item-family-batch-art-priority.png' });
    for (const name of ['Design 41', 'Design 42', 'Design 43']) await artGroups.filter({ hasText: `${name} ·` }).locator('.thing-stack-combiner-card').first().click();
    await expect(artGroups).toHaveCount(3);
    expect(state.requests.filter(r => r.path.endsWith('/draft/choices'))).toHaveLength(1);
    await page.locator('#thingStackCombinerNextBtn').click();
    await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/choices')).length).toBe(2);
    const second = state.requests.filter(r => r.path.endsWith('/draft/choices'))[1].body;
    expect(second.art).toHaveLength(3);
    expect(second.art.map(row => row.familyName).sort()).toEqual(['Design 41', 'Design 42', 'Design 43']);
    expect(state.requests.filter(r => r.path.endsWith('/draft/commit'))).toHaveLength(0);
    expect(state.errors).toEqual([]);
});

test('failed local choice batch remains editable and Save Draft & Close retries one atomic batch', async ({ page }) => {
    const state = await setup(page, { savedDraft: sparseBatchDraft() });
    await expect(modal(page).locator('.thing-family-migration__group')).toHaveCount(3);
    await card(page, 'sparse_2_0').click();
    await card(page, 'sparse_202_0').click();
    await card(page, 'sparse_546_0').click();
    state.failBatch = 'TEMPORARY_FAILURE';
    await page.locator('#thingStackCombinerNextBtn').click();
    const error = page.getByRole('dialog', { name: 'Operation stopped' });
    await expect(error).toContainText('The choice batch could not be saved.');
    await error.getByRole('button', { name: 'Close' }).click();
    await expect(modal(page).locator('.thing-family-migration__group')).toHaveCount(3);
    await expect(card(page, 'sparse_2_0')).toHaveAttribute('aria-pressed', 'true');
    await card(page, 'sparse_2_1').click();
    await page.locator('#thingStackCombinerCancelBtn').click();
    await expect(modal(page)).toBeHidden();
    const batches = state.requests.filter(r => r.path.endsWith('/draft/choices'));
    expect(batches).toHaveLength(2);
    expect(batches[1].body.keepers.find(row => row.groupId === 'sparse_2').keeperThingId).toBe('sparse_2_1');
    expect(state.draft.groups[2].keeperThingId).toBe('sparse_2_1');
    expect(state.errors).toEqual([]);
});

test('structured stale batch offers explicit refresh and retains compatible local choices', async ({ page }) => {
    const state = await setup(page, { savedDraft: sparseBatchDraft() });
    await expect(modal(page).locator('.thing-family-migration__group')).toHaveCount(3);
    for (const id of ['sparse_2_0', 'sparse_202_0', 'sparse_546_0']) await card(page, id).click();
    state.failBatch = 'ITEM_MIGRATION_STALE_DRAFT';
    await page.locator('#thingStackCombinerNextBtn').click();
    const error = page.getByRole('dialog', { name: 'Operation stopped' });
    await expect(error).toContainText('The choice batch could not be saved.');
    await error.getByRole('button', { name: 'Close' }).click();
    await expect(card(page, 'sparse_2_0')).toHaveAttribute('aria-pressed', 'true');
    const refresh = modal(page).getByRole('button', { name: 'Refresh Review' });
    await expect(refresh).toBeVisible();
    state.draft.sourceFingerprint = 'source_2';
    await refresh.click();
    await expect(card(page, 'sparse_2_0')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#thingStackCombinerProgress')).toContainText('0 items left');
    await page.locator('#thingStackCombinerNextBtn').click();
    await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/choices')).length).toBe(2);
    const latest = state.requests.filter(r => r.path.endsWith('/draft/choices')).at(-1).body;
    expect(latest.sourceFingerprint).toBe('source_2');
    expect(latest.keepers).toHaveLength(3);
    expect(state.requests.filter(r => r.path.endsWith('/draft/commit'))).toHaveLength(0);
    expect(state.errors).toEqual([]);
});


test('aggregate skipped records appear safely in the native review and stay open during choices', async ({ page }) => {
    const savedDraft = draft();
    savedDraft.source = { skippedMembers: [{ thingId: 'thing_3498', thing: { name: 'Pillar <unsafe>' }, kind: 'legacy-invalid', field: 'things.thing_3498.level', reason: 'No positive absolute level.', fix: 'Resolve its level from an authoritative source.' }] };
    await setup(page, { savedDraft });
    const details = modal(page).locator('details[data-skipped-items]');
    await expect(details.locator('summary')).toHaveText('1 legacy item left unchanged');
    await details.locator('summary').click();
    await expect(details).toContainText('Pillar <unsafe> (thing_3498)');
    await expect(details).toContainText('things.thing_3498.level');
    await expect(details.locator('unsafe')).toHaveCount(0);
    await card(page, 'lantern_a').click();
    await expect(details).toHaveJSProperty('open', true);
    await expect(details).toContainText('Resolve its level from an authoritative source.');
});

test('a completed audit shows one aggregate notice for skipped legacy items', async ({ page }) => {
    const skippedItems = [{ thingId: 'thing_3498', name: 'Pillar', kind: 'legacy-invalid', field: 'things.thing_3498.level', reason: 'No level.', fix: 'Resolve its level.' }, { thingId: 'thing_1489', name: 'Herbs', kind: 'unplaced', field: 'things.thing_1489.holder', reason: 'No holder.' }];
    const state = await setup(page, { required: false, skippedItems });
    await expect(page.getByText('2 legacy items left unchanged; review continues.')).toHaveCount(1);
    expect(state.requests.filter(request => request.path.includes('/migration/draft'))).toHaveLength(0);
});


for (const unsafe of [false, true]) test(`successful migration ${unsafe ? 'reports kept-separate groups' : 'without kept-separate groups has no warning'}`, async ({ page }) => {
    const savedDraft = draft(); savedDraft.groups[0].keeperThingId = 'lantern_a'; savedDraft.readyToCommit = true;
    const state = await setup(page, { savedDraft });
    state.commitReceipt = unsafe ? { unmergedPartitions: [{ field: 'chatHistory.1.metadata.unknown', reason: 'Unsupported reference.' }] } : { applied: true };
    await expect(modal(page)).toBeVisible();
    await expect(page.locator('#thingStackCombinerNextBtn')).toHaveText('Apply Reviewed Migration');
    await page.locator('#thingStackCombinerNextBtn').click();
    await expect(modal(page)).toBeHidden();
    await expect.poll(() => state.requests.filter(r => r.path.endsWith('/draft/commit')).length).toBe(1);
    const notice = page.getByText('Migration applied. 1 stack group was kept separate to preserve references.');
    await expect(notice).toHaveCount(unsafe ? 1 : 0);
    expect(state.errors).toEqual([]);
});
