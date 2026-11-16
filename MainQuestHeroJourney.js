'use strict';

// The order is part of the saved main quest's stage contract. Descriptions
// explain narrative functions without prescribing a player action or outcome.
const BEATS = Object.freeze([
    { name: 'Ordinary World', description: 'Show the character’s present life and what matters before the central change.' },
    { name: 'Call to Adventure', description: 'Introduce a problem or opportunity that could draw the character into the quest.' },
    { name: 'Refusal of the Call', description: 'Give doubt, competing duties, or an obstacle weight; do not require the player to refuse.' },
    { name: 'Meeting with the Mentor', description: 'Offer guidance, a clue, or useful support without deciding the player’s actions.' },
    { name: 'Crossing the First Threshold', description: 'Bring the conflict into a new situation with consequences for the character’s choices.' },
    { name: 'Tests, Allies, Enemies', description: 'Let choices reveal challenges, possible allies, and opposition.' },
    { name: 'Approach to the Inmost Cave', description: 'Bring the central conflict closer and clarify what is at stake.' },
    { name: 'Ordeal', description: 'Confront a consequential crisis; danger need not mean death or a forced sacrifice.' },
    { name: 'Reward (Seizing the Sword)', description: 'Show what the character gains or learns from the crisis, including unexpected outcomes.' },
    { name: 'The Road Back', description: 'Carry the consequences toward the wider world as opposition or obligations remain.' },
    { name: 'Resurrection', description: 'Test how the character and world have changed without requiring literal death or rebirth.' },
    { name: 'Return with the Elixir', description: 'Show what the character brings back and how the world is affected.' }
].map((beat, index) => Object.freeze({ number: index + 1, ...beat })));

module.exports = { BEATS };
