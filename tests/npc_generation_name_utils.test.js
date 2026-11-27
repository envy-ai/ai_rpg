const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildRecentHostilePromptEntries,
  findSameLocationNpcByName,
  filterGeneratedNpcsAgainstSameLocationDuplicates
} = require('../NpcGenerationNameUtils.js');

test('recent hostile prompt entries keep the newest profile per name before applying the 30-name cap', () => {
  const hostile = { isHostile: true, isNPC: true, race: 'Animal', class: 'Beast' };
  const oldHostiles = Array.from({ length: 30 }, (_, index) => ({
    ...hostile,
    name: `Crawler${index}`,
    createdAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString()
  }));
  const npcs = [
    ...oldHostiles,
    { ...hostile, name: 'Shard Hound', currentLocation: 'old', createdAt: '2026-02-01' },
    { ...hostile, name: 'Shard-Hound 1', currentLocation: 'new', class: 'Pursuer', createdAt: '2026-02-02', isDead: true },
    { ...hostile, name: 'Shard-Hound 2', currentLocation: 'new' },
    { ...hostile, name: 'Automaton 7', race: 'Construct', createdAt: '2026-02-03' },
    { ...hostile, name: 'Civilian', isHostile: false, createdAt: '2026-02-04' },
    { ...hostile, name: 'Player', isNPC: false, createdAt: '2026-02-05' }
  ];
  const entries = buildRecentHostilePromptEntries(npcs.values());
  assert.equal(entries.length, 30);
  assert.deepEqual(entries.slice(0, 3), [
    { name: 'Automaton 7', race: 'Construct', class: 'Beast' },
    { name: 'Shard-Hound', race: 'Animal', class: 'Pursuer' },
    { name: 'Crawler29', race: 'Animal', class: 'Beast' }
  ]);
  assert.equal(entries.at(-1).name, 'Crawler2');
});

test('findSameLocationNpcByName only matches NPCs in the provided location', () => {
  const locationA = {
    id: 'loc-a',
    npcIds: ['npc-a']
  };
  const locationB = {
    id: 'loc-b',
    npcIds: ['npc-b']
  };
  const playersById = new Map([
    ['npc-a', { id: 'npc-a', name: 'Mara Voss', isNPC: true }],
    ['npc-b', { id: 'npc-b', name: 'Mara Voss', isNPC: true }]
  ]);

  const matchInA = findSameLocationNpcByName({
    name: 'Mara Voss',
    location: locationA,
    playersById
  });
  const matchInB = findSameLocationNpcByName({
    name: 'Mara Voss',
    location: locationB,
    playersById
  });

  assert.equal(matchInA?.id, 'npc-a');
  assert.equal(matchInB?.id, 'npc-b');
});

test('findSameLocationNpcByName ignores a leading the on either side', () => {
  const location = {
    id: 'loc-a',
    npcIds: ['npc-a']
  };
  const playersById = new Map([
    ['npc-a', { id: 'npc-a', name: 'The Brass Warden', isNPC: true }]
  ]);

  assert.equal(findSameLocationNpcByName({
    name: 'Brass Warden',
    location,
    playersById
  })?.id, 'npc-a');

  playersById.get('npc-a').name = 'Brass Warden';
  assert.equal(findSameLocationNpcByName({
    name: 'The Brass Warden',
    location,
    playersById
  })?.id, 'npc-a');
});

test('filterGeneratedNpcsAgainstSameLocationDuplicates skips only same-location duplicates', () => {
  const locationA = {
    id: 'loc-a',
    npcIds: ['npc-a']
  };
  const locationB = {
    id: 'loc-b',
    npcIds: ['npc-b']
  };
  const playersById = new Map([
    ['npc-a', { id: 'npc-a', name: 'Mara Voss', isNPC: true }],
    ['npc-b', { id: 'npc-b', name: 'Iven Holt', isNPC: true }]
  ]);

  const memoryMap = new Map([
    ['mara voss', ['Existing memory']],
    ['iven holt', ['Different location memory']],
    ['talia reed', ['Fresh npc memory']]
  ]);

  const result = filterGeneratedNpcsAgainstSameLocationDuplicates({
    npcDataList: [
      { name: 'Mara Voss', locationId: 'loc-a' },
      { name: 'Iven Holt', locationId: 'loc-a' },
      { name: 'Talia Reed', locationId: 'loc-a' }
    ],
    memoryMap,
    resolveTargetLocation: npcData => (npcData.locationId === 'loc-a' ? locationA : locationB),
    playersById
  });

  assert.deepEqual(
    result.npcDataList.map(npc => npc.name),
    ['Iven Holt', 'Talia Reed']
  );
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].existingNpc.id, 'npc-a');
  assert.equal(result.memoryMap.has('mara voss'), false);
  assert.equal(result.memoryMap.has('iven holt'), true);
});
