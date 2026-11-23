(function (root, factory) {
    const exported = factory();
    if (typeof module === 'object' && module.exports) module.exports = exported;
    else root.PlayerMovementSummary = exported;
})(typeof window === 'undefined' ? globalThis : window, function () {
    'use strict';

    function normalizeIdentifier(value, label) {
        if (typeof value !== 'string' || !value.trim()) {
            throw new Error(`${label} must be a non-empty string.`);
        }
        return value.trim();
    }

    function formatPlayerMovementSummary({
        playerName,
        destinationName,
        nonPartyNames = [],
        partyMoved = false
    } = {}) {
        const player = normalizeIdentifier(playerName, 'Movement summary player name');
        const destination = normalizeIdentifier(destinationName, 'Movement summary destination name');
        if (!Array.isArray(nonPartyNames)) {
            throw new TypeError('Movement summary non-party names must be an array.');
        }
        if (typeof partyMoved !== 'boolean') {
            throw new TypeError('Movement summary partyMoved must be a boolean.');
        }

        const seen = new Set([player.normalize('NFC').toLowerCase()]);
        const actors = [player];
        for (const [index, rawName] of nonPartyNames.entries()) {
            const name = normalizeIdentifier(rawName, `Movement summary non-party name ${index + 1}`);
            const key = name.normalize('NFC').toLowerCase();
            if (!seen.has(key)) {
                actors.push(name);
                seen.add(key);
            }
        }
        if (partyMoved) actors.push('the party');
        const subject = actors.length === 1
            ? actors[0]
            : actors.length === 2
                ? `${actors[0]} and ${actors[1]}`
                : `${actors.slice(0, -1).join(', ')}, and ${actors.at(-1)}`;
        return `${subject} moved to ${destination}.`;
    }

    function formatAutomaticPlayerMovementSummary({ currentPlayer, destinationName, characters } = {}) {
        const members = currentPlayer?.partyMembers === undefined ? [] : currentPlayer.partyMembers;
        if (!Array.isArray(members)) {
            throw new TypeError('Automatic movement summary partyMembers must be an array.');
        }
        const partyMembers = members.map(member => {
            const actor = typeof member === 'string' ? characters?.get(member) : member;
            if (!actor || typeof actor !== 'object') {
                throw new Error(`Automatic movement summary party member "${String(member)}" is unavailable.`);
            }
            return actor;
        });
        return formatPlayerMovementSummary({
            playerName: currentPlayer?.name,
            destinationName,
            partyMoved: partyMembers.some(member => member.isNPC === true && member.isDead !== true)
        });
    }

    return { formatPlayerMovementSummary, formatAutomaticPlayerMovementSummary };
});
