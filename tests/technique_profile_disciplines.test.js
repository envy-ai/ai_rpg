'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Utils = require('../Utils.js');
const TechniqueService = require('../TechniqueService.js');
const { parseTechniqueDisciplineGroupXml } = require('../TechniqueXml.js');
const { withTechniqueWorld, mechanics, addDefinition } = require('./helpers/techniqueIntegrationFixtures.js');

const parseGroup = (parentId, child, disciplinePolicy) => parseTechniqueDisciplineGroupXml(
    Utils.parseXmlDocumentStrict(`<discipline><disciplineId>${parentId}</disciplineId><techniques><technique>${child}</technique></techniques></discipline>`, 'text/xml').documentElement,
    { disciplinePolicy }
);
const candidate = '<candidate><name>New Move</name><description>A practiced action.</description><semanticKey>new-move</semanticKey><revisions><revision><target><kind>self</kind></target><check><kind>automatic</kind></check></revision></revisions></candidate>';
const guard = () => mechanics({ effects: [{ id: 'guard', kind: 'buff', status: { name: 'Guard', description: 'A ward.', duration: 2, attributes: [{ attribute: 'Strength', modifier: 1 }] } }] });

test('profile disciplines reuse canonical IDs, retain definitions, and survive roster replacement and hydration', async () => {
    await withTechniqueWorld(async () => {
        assert.equal(TechniqueService.getAutomaticTechniqueDisciplines(), null);
        const known = addDefinition('technique-profile-known', guard());
        TechniqueService.configureProfileDisciplines([{ name: 'Integration Discipline', description: 'Authored description.', publicAccess: false }]);
        const first = TechniqueService.getAutomaticTechniqueDisciplines();
        const configured = first.disciplines.find(value => value.id === 'discipline-integration');
        const misc = first.disciplines.find(value => value.id === first.miscellaneousId);
        assert.equal(configured.description, 'Authored description.');
        assert.equal(configured.publicAccess, false);
        assert.equal(misc.name, 'Miscellaneous');
        assert.equal(misc.publicAccess, true);
        assert.deepEqual(TechniqueService.getDefinition(known.id).disciplineIds, known.disciplineIds);

        TechniqueService.configureProfileDisciplines([{ name: 'Alchemy', description: 'Practical mixtures.', publicAccess: true }]);
        const replaced = TechniqueService.getAutomaticTechniqueDisciplines();
        assert.equal(replaced.miscellaneousId, first.miscellaneousId);
        assert.equal(replaced.disciplines.some(value => value.id === configured.id), false);
        assert.deepEqual(TechniqueService.getDefinition(known.id).disciplineIds, known.disciplineIds);
        assert.ok(TechniqueService.getDisciplines().some(value => value.id === configured.id));

        const saved = JSON.parse(JSON.stringify(TechniqueService.toJSON()));
        TechniqueService.hydrate(saved);
        assert.deepEqual(TechniqueService.getAutomaticTechniqueDisciplines(), replaced);
        assert.deepEqual(TechniqueService.getDefinition(known.id).disciplineIds, known.disciplineIds);
    });
});

test('empty and absent profile lists differ for novel placement and preserve actual legacy memberships', async () => {
    await withTechniqueWorld(async () => {
        const known = addDefinition('technique-profile-legacy', guard());
        TechniqueService.addDiscipline({ id: 'discipline-unrelated', name: 'Unrelated', description: 'A separate practice.', publicAccess: false });
        TechniqueService.configureProfileDisciplines([]);
        const policy = TechniqueService.getAutomaticTechniqueDisciplines();
        assert.deepEqual(policy.disciplines.map(value => value.id), [policy.miscellaneousId]);
        assert.equal(parseGroup(policy.miscellaneousId, candidate, policy).techniques[0].candidate.disciplineId, policy.miscellaneousId);
        assert.throws(() => parseGroup('discipline-integration', candidate, policy), /world-profile placement choice/);
        assert.throws(() => parseGroup('missing-discipline', candidate, policy), /Unknown discipline.*Miscellaneous/s);
        assert.deepEqual(parseGroup('discipline-integration', `<techniqueId>${known.id}</techniqueId>`, policy).techniques[0], { techniqueId: known.id, disciplineId: 'discipline-integration' });
        assert.throws(() => parseGroup('discipline-unrelated', `<techniqueId>${known.id}</techniqueId>`, policy), /world-profile placement choice/);
        assert.deepEqual(TechniqueService.getDefinition(known.id).disciplineIds, known.disciplineIds);

        TechniqueService.hydrate(JSON.parse(JSON.stringify(TechniqueService.toJSON())));
        assert.deepEqual(TechniqueService.getAutomaticTechniqueDisciplines(), policy);
        TechniqueService.configureProfileDisciplines(null);
        const legacyPolicy = TechniqueService.getAutomaticTechniqueDisciplines();
        assert.ok(legacyPolicy.disciplines.some(value => value.id === 'discipline-integration'));
        assert.equal(parseGroup('discipline-integration', candidate, legacyPolicy).techniques[0].candidate.disciplineId, 'discipline-integration');
    });
});
