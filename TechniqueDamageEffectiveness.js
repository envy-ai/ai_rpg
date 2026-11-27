'use strict';

const { runTechniqueAssessment } = require('./TechniqueAssessmentPrompt.js');
const Utils = require('./Utils.js');
const { parseTechniqueXmlValue, writeTechniqueXmlValue } = require('./TechniqueXml.js');
const { XMLSerializer } = require('@xmldom/xmldom');
const { extractTinyBrainXmlResponse } = require('./TinyBrainXmlResponse.js');
const { resolveDamageEffectivenessMultiplier } = require('./DamageEffectiveness.js');

function renderTechniqueDamageFacts(facts) {
    const document = Utils.parseXmlDocumentStrict('<damageAssessmentFacts/>', 'text/xml');
    const ancestors = new Set();
    const write = (node, value, path) => {
        if (value === null) {
            node.setAttribute('type', 'null');
            return;
        }
        if (['string', 'number', 'boolean'].includes(typeof value)) {
            node.setAttribute('type', typeof value);
            writeTechniqueXmlValue(node, value, typeof value === 'string' ? 'text' : typeof value);
            return;
        }
        if (!value || typeof value !== 'object' || ancestors.has(value)) {
            throw new Error(`${path} must contain finite scalar facts, objects, or lists without circular references.`);
        }
        const isList = Array.isArray(value);
        node.setAttribute('type', isList ? 'list' : 'object');
        ancestors.add(value);
        const entries = isList ? value.map((entry, index) => [index, entry]) : Object.entries(value);
        for (const [key, entry] of entries) {
            if (entry === undefined && !isList) continue;
            const tag = isList ? ({ assessments: 'assessment', statusEffects: 'statusEffect' }[node.tagName] || 'entry') : key;
            if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(tag)) {
                throw new Error(`${path}.${key} is not a valid XML fact field name; provide a canonical field name containing letters, digits, underscores, hyphens, or dots.`);
            }
            const child = document.createElement(tag);
            write(child, entry, isList ? `${path}[${key}]` : `${path}.${key}`);
            node.appendChild(child);
        }
        ancestors.delete(value);
    };
    write(document.documentElement, facts, 'damageAssessmentFacts');
    return new XMLSerializer().serializeToString(document.documentElement);
}

function parseTechniqueDamageEffectiveness(response, count) {
    const xml = extractTinyBrainXmlResponse(response, 'damageEffectiveness');
    const root = Utils.parseXmlDocumentStrict(xml, 'text/xml').documentElement;
    if (root.tagName !== 'damageEffectiveness') throw new Error('Expected one damageEffectiveness root.');
    const ratings = parseTechniqueXmlValue(root, { tag: 'rating', item: 'number' }, 'damageEffectiveness');
    if (ratings.length !== count) throw new Error(`damageEffectiveness requires exactly ${count} rating elements in the supplied assessment order; received ${ratings.length}.`);
    ratings.forEach((rating, index) => {
        try { resolveDamageEffectivenessMultiplier(rating); }
        catch (cause) { throw new Error(`damageEffectiveness.rating[${index}]: ${cause.message}`, { cause }); }
    });
    return ratings;
}

async function assessTechniqueDamageEffectiveness({ actor, technique, source, weapon, assessments, promptEnv, clientId = null, conversation = null }) {
    if (!promptEnv || typeof promptEnv.render !== 'function') throw new Error('Technique damage assessment requires the native prompt environment.');
    const facts = {
        actor: { name: actor.name, description: actor.description, class: actor.class, race: actor.race },
        technique: { name: technique.name, description: technique.description }, source, weapon,
        assessments: assessments.map(({ target, effect, check }) => {
            const mechanics = JSON.parse(JSON.stringify(effect));
            if (mechanics.check) delete mechanics.check.damageEffectiveness;
            const effectiveCheck = { ...check };
            delete effectiveCheck.damageEffectiveness;
            return { effect: mechanics, check: effectiveCheck, target: { name: target.name, description: target.description,
                class: target.class, race: target.race, resistances: target.resistances,
                vulnerabilities: target.vulnerabilities, statusEffects: target.getStatusEffects().map(status => ({ name: status.name, description: status.description })) } };
        })
    };
    const systemPrompt = 'Assess current-target damage effectiveness using the ordinary attack rules. Return only the requested XML ratings; apply no effects and invent no rolls.';
    const generationPrompt = promptEnv.render('_includes/technique-damage-effectiveness.njk', {
        factsXml: renderTechniqueDamageFacts(facts), count: assessments.length
    });
    return runTechniqueAssessment({
        label: 'technique_damage_effectiveness', title: 'Technique damage assessment',
        systemPrompt, generationPrompt, expectedXmlRootTag: 'damageEffectiveness', clientId, conversation,
        parse: response => parseTechniqueDamageEffectiveness(response, assessments.length),
        buildRetryInstruction: error => `${error.message}\nReturn corrected damageEffectiveness XML with one rating per supplied assessment, preserving their order.`
    });
}

module.exports = { assessTechniqueDamageEffectiveness, parseTechniqueDamageEffectiveness };
