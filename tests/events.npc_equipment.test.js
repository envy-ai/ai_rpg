'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Events = require('../Events.js');

const equipXml = '<equipItem><npcName>Ada</npcName><fullItemName>itemfamily_1</fullItemName><action>equip</action><slotName>Right hand</slotName></equipItem>';

test('standard and TinyBrain event parsers accept shared NPC equipment XML', () => {
    const parsed = Events._parseXmlEventCheckResponse(`<events>${equipXml}</events>`);
    assert.deepEqual(parsed.structured.parsed.equip_item, [{ npcName: 'Ada', fullItemName: 'itemfamily_1', action: 'equip', slotName: 'Right hand' }]);
    const stage = Events._buildTinyBrainEventStages({}).find(value => value.id === 'items');
    assert.ok(stage.allowedTags.includes('equipItem'));
    const accepted = Events.parseTinyBrainEventXmlStage(`<events>${equipXml}</events>`, { stageId: 'items', allowedTags: stage.allowedTags });
    assert.match(accepted.value.xml, /<equipItem>/);
    assert.throws(() => Events._parseXmlEventCheckResponse('<events><equipItem><npcName>Ada</npcName><fullItemName>Sword</fullItemName><action>wear</action></equipItem></events>'));
});
