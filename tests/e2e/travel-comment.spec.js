'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { test, expect } = require('@playwright/test');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'views/index.njk'), 'utf8');
function section(start, end) {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first);
    if (first < 0 || last < 0) throw new Error(`Cannot find client travel section: ${start}`);
    return source.slice(first, last);
}

test('blank exit and map travel comments describe the living automatic party', async ({ page }) => {
    await page.setContent('<!doctype html><title>Travel comment fixture</title>');
    await page.addScriptTag({ path: path.join(root, 'public/js/player-movement-summary.js') });
    await page.addScriptTag({ content: `
        let lastRenderedLocation = { id: 'origin' };
        const resolveDestinationNameStrict = () => 'Tower Maintenance Bay';
        const shouldUseEventMove = () => false;
        const shouldPromptBypassMove = () => false;
        const ensureLocationRegionMembershipReadyForMovement = async () => true;
        const showLocationOverlay = () => {};
        const hideLocationOverlay = () => {};
        const performDirectMove = async (...args) => { window.moves.push(args); return true; };
        const findExitForDestination = () => null;
        const ensureLocationNameCached = async () => ({ name: 'Tower Maintenance Bay' });
        const fetchMapFastTravelPreview = async () => ({ destination: { name: 'Tower Maintenance Bay' }, travelTimeMinutes: 0 });
        const confirmMapFastTravel = async () => ({ confirmed: true, actionText: '' });
        const teleportNpcToLocation = async (...args) => { window.moves.push(args); };
        ${section('async function moveToLocation(moveRequest)', '            async function performDirectMove(')}
        ${section('async function travelToAdjacentLocationFromMap(', '            window.travelToAdjacentLocationFromMap =')}
        window.testExitMove = moveToLocation;
        window.testMapMove = travelToAdjacentLocationFromMap;
    ` });
    const result = await page.evaluate(async () => {
        window.guardPendingPlayerAbilitySelection = () => false;
        window.currentNpcData = new Map([
            ['party', { id: 'party', name: 'Mira', isNPC: true, isDead: false }],
            ['dead', { id: 'dead', name: 'Fallen', isNPC: true, isDead: true }],
            ['local', { id: 'local', name: 'Bystander', isNPC: true, isDead: false }]
        ]);
        window.calls = [];
        window.moves = [];
        window.AIRPG_CHAT = { dispatchAutomatedMessage: async text => { window.calls.push(text); return {}; } };
        const exit = { destination: 'destination', destinationName: 'Tower Maintenance Bay' };
        for (const partyMembers of [['party'], ['dead'], []]) {
            window.currentPlayerData = { id: 'player', name: 'Exis', partyMembers };
            await window.testExitMove({ exit, originLocationId: 'origin' });
            await window.testMapMove('destination', { focusAdventureTab: false });
        }
        return { calls: window.calls, moves: window.moves.length };
    });
    expect(result.calls).toEqual([
        '# Exis and the party moved to Tower Maintenance Bay.', '# Exis and the party moved to Tower Maintenance Bay.',
        '# Exis moved to Tower Maintenance Bay.', '# Exis moved to Tower Maintenance Bay.',
        '# Exis moved to Tower Maintenance Bay.', '# Exis moved to Tower Maintenance Bay.'
    ]);
    expect(result.moves).toBe(6);
});
