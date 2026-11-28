'use strict';

const Utils = require('./Utils.js');
const { normalizeAttackCircumstances } = require('./CircumstanceModifiers.js');
const { runTechniqueAssessment } = require('./TechniqueAssessmentPrompt.js');
const { xmlValue } = require('./TechniqueSelectionContext.js');
const { parseTechniqueXmlValue } = require('./TechniqueXml.js');
const { extractTinyBrainXmlResponse } = require('./TinyBrainXmlResponse.js');

function parseTechniqueCircumstances(response, checks) {
    const xml = extractTinyBrainXmlResponse(response, 'techniqueCircumstances');
    const root = Utils.parseXmlDocumentStrict(xml, 'text/xml').documentElement;
    if (root.tagName !== 'techniqueCircumstances') throw new Error('Expected one techniqueCircumstances root.');
    if (root.attributes.length || Array.from(root.childNodes).some(node => [3, 4].includes(node.nodeType) && node.nodeValue.trim())) {
        throw new Error('techniqueCircumstances requires only check children and no attributes.');
    }
    const rows = Array.from(root.childNodes).filter(node => node.nodeType === 1);
    if (rows.length !== checks.length || rows.some(node => node.tagName !== 'check')) {
        throw new Error(`techniqueCircumstances requires exactly ${checks.length} ordered check elements. Use <check/> for a check with no modifiers.`);
    }
    const fields = { amount: 'number', reason: 'text' };
    return rows.map((node, index) => {
        const path = `techniqueCircumstances.check[${index}]`;
        if (node.attributes.length || Array.from(node.childNodes).some(child => [3, 4].includes(child.nodeType) && child.nodeValue.trim())) {
            throw new Error(`${path} requires modifier child elements without attributes or loose text.`);
        }
        const modifiers = { attackerCircumstanceModifier: [], defenderCircumstanceModifier: [] };
        for (const child of Array.from(node.childNodes).filter(child => child.nodeType === 1)) {
            const name = child.tagName;
            if (!Object.hasOwn(modifiers, name) || (name === 'defenderCircumstanceModifier' && checks[index].kind === 'skill')) {
                throw new Error(`${path}.${name} is unsupported for this check. Use attackerCircumstanceModifier, and use defenderCircumstanceModifier only for an attack or opposed check.`);
            }
            const entry = parseTechniqueXmlValue(child, fields, `${path}.${name}[${modifiers[name].length}]`);
            if (!entry.reason) throw new Error(`${path}.${name}.reason is required. Name the specific circumstance or omit the modifier.`);
            modifiers[name].push(entry);
        }
        return normalizeAttackCircumstances(modifiers, path);
    });
}

function actorFacts(actor, inParentContext) {
    const { id, name, health, maxHealth } = actor;
    if (inParentContext) return { id, name, health, maxHealth };
    return { id, name, health, maxHealth, description: actor.description, hiddenFromPlayer: actor.hiddenFromPlayer,
        needs: actor.getNeedSentencePromptContext(),
        statusEffects: actor.getStatusEffects().map(({ name, description }) => ({ name, description })),
        gear: Object.values(actor.getGear()).filter(slot => slot.item).map(slot => slot.item.name) };
}

async function assessTechniqueCircumstances({ actor, technique, intent, area, weaponName, checks, scene, promptEnv, clientId = null, conversation = null }) {
    const actors = new Map([[actor.id, actor]]);
    for (const { target } of checks) actors.set(target.id, target);
    const facts = {
        actorId: actor.id, ...(scene && { scene }), intent, technique, area, weaponName,
        actors: [...actors.values()].map(character => actorFacts(character, conversation?.contextActorIds?.has(character.id))),
        checks: checks.map(({ target, check }) => ({ targetId: target.id, ...check }))
    };
    const systemPrompt = 'Assess immediate circumstances using the ordinary attack modifier rules. Return only the requested XML and leave all rolls and mechanics to the engine.';
    const generationPrompt = promptEnv.render('_includes/technique-circumstance-modifiers.njk', {
        factsXml: xmlValue('techniqueCheckFacts', facts), count: checks.length, inheritsContext: conversation !== null
    });
    return runTechniqueAssessment({
        label: 'technique_circumstances', title: 'Technique circumstance assessment',
        systemPrompt, generationPrompt, expectedXmlRootTag: 'techniqueCircumstances', clientId, conversation,
        parse: response => parseTechniqueCircumstances(response, checks.map(row => row.check)),
        buildRetryInstruction: error => `${error.message}\nReturn the corrected techniqueCircumstances XML for all supplied checks in the original order.`
    });
}

module.exports = { assessTechniqueCircumstances, parseTechniqueCircumstances };
