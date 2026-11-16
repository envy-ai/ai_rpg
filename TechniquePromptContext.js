'use strict';

const FormulaVariables = require('./public/js/technique-formula-variables.js');

const clone = value => JSON.parse(JSON.stringify(value));
const pick = (value, keys) => Object.fromEntries(keys.filter(key => value[key] !== undefined).map(key => [key, clone(value[key])]));

function compactMechanics(mechanics) {
    return pick(mechanics, ['revision', 'acquisitionRequirements', 'useRequirements', 'target', 'check', 'costs', 'failureCosts', 'effects']);
}

function compactTechnique(technique) {
    return {
        ...pick(technique, ['techniqueId', 'name', 'description', 'disciplineId', 'disciplineName', 'learned', 'balanceImprovements', 'selectedSourceId', 'available', 'blockers']),
        sources: technique.sources.map(source => ({
            ...pick(source, ['sourceId', 'sourceKind', 'itemId', 'itemName', 'statusId', 'statusName', 'abilityId', 'abilityName', 'definitionRevision', 'personalRevision', 'costs', 'failureCosts', 'requiresWeaponSelection', 'available', 'blockers']),
            mechanics: compactMechanics(source.mechanics)
        }))
    };
}

const markdownText = value => String(value).replace(/\s+/g, ' ').trim().replace(/[\\`*_{}\[\]()#!|>~]/g, '\\$&');
const markdownId = (value, path) => {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${path} requires a nonempty saved ID. Restore the native source identity before starting-technique authoring.`);
    }
    if (!/[\[\]`\r\n]/.test(value)) return `[${value}]`;
    const longestRun = Math.max(0, ...[...value.matchAll(/`+/g)].map(match => match[0].length));
    const delimiter = '`'.repeat(longestRun + 1);
    const padding = /^`|`$|^\s|\s$/.test(value) ? ' ' : '';
    return `${delimiter}${padding}${value}${padding}${delimiter}`;
};
const unavailableNote = source => {
    if (source.available !== false) return '';
    const reasons = [...new Set((source.blockers || []).map(markdownText).filter(Boolean))];
    return ` (currently unavailable${reasons.length ? `: ${reasons.join('; ')}` : ''})`;
};

function renderStartingTechniqueSources(techniques) {
    if (!Array.isArray(techniques)) throw new TypeError('Starting technique sources must be an array.');
    return techniques.map((technique, techniqueIndex) => {
        if (!technique?.techniqueId || !technique?.name || !Array.isArray(technique.sources)) {
            throw new Error('Starting technique source requires techniqueId, name, and sources.');
        }
        const clauses = [];
        const sourceKeys = new Map();
        const techniqueId = markdownId(technique.techniqueId, `techniques[${techniqueIndex}].techniqueId`);
        for (const [sourceIndex, source] of technique.sources.entries()) {
            if (source.sourceKind === 'learned') {
                clauses.push(`Learned${unavailableNote(source)}`);
                continue;
            }
            const kind = source.sourceKind;
            if (kind !== 'equipment' && kind !== 'status') {
                throw new Error(`techniques[${techniqueIndex}].sources[${sourceIndex}].sourceKind is ${JSON.stringify(kind)}; use learned, equipment, or status from a native technique source.`);
            }
            const id = kind === 'equipment' ? source.itemId : kind === 'status' ? source.statusId : null;
            const name = kind === 'equipment' ? source.itemName : kind === 'status' ? source.statusName : null;
            if (!id || !name || !source.sourceId) throw new Error(`techniques[${techniqueIndex}].sources[${sourceIndex}] lacks its ${kind} ID, name, or sourceId; restore the native grant identity before starting-technique authoring.`);
            const sourceId = markdownId(source.sourceId, `techniques[${techniqueIndex}].sources[${sourceIndex}].sourceId`);
            const label = kind === 'equipment' ? 'item' : kind === 'status' ? 'status' : null;
            const key = `${kind}:${id}`;
            sourceKeys.set(key, (sourceKeys.get(key) || 0) + 1);
            let clause = `Granted by ${label} “${markdownText(name)}” ${markdownId(id, `techniques[${techniqueIndex}].sources[${sourceIndex}].${kind === 'equipment' ? 'itemId' : 'statusId'}`)}`;
            if (source.abilityId) {
                if (!source.abilityName) throw new Error(`techniques[${techniqueIndex}].sources[${sourceIndex}].abilityName is required with abilityId; restore the native ability source name.`);
                clause += ` from ability “${markdownText(source.abilityName)}” ${markdownId(source.abilityId, `techniques[${techniqueIndex}].sources[${sourceIndex}].abilityId`)}`;
            }
            clause += unavailableNote(source);
            clauses.push({ key, sourceId, text: clause });
        }
        const renderedClauses = clauses.map(clause => typeof clause === 'string' ? clause :
            `${clause.text}${sourceKeys.get(clause.key) > 1 ? ` (source ${clause.sourceId})` : ''}`);
        if (!renderedClauses.length) throw new Error(`techniques[${techniqueIndex}].sources is empty; restore at least one learned or active grant source.`);
        if (!technique.sources.some(source => source.sourceKind === 'learned')) renderedClauses.push('not learned');
        if (technique.available === false && technique.sources.some(source => source.available !== false)) renderedClauses.push('Currently unavailable');
        const shortDescription = typeof technique.shortDescription === 'string' ? markdownText(technique.shortDescription) : '';
        const purpose = shortDescription ? ` — ${shortDescription}${/[.!?]$/.test(shortDescription) ? '' : '.'}` : '';
        return `* ${markdownText(technique.name)} ${techniqueId}${purpose} ${renderedClauses.join('; ')}.`;
    }).join('\n');
}

/** Prompt-only projection. Persisted mechanics and client/editor DTOs stay complete. */
function compactTechniquePromptContext(contexts, { startingTechniqueSources = false } = {}) {
    if (!Array.isArray(contexts)) throw new TypeError('Technique prompt contexts must be an array.');
    if (typeof startingTechniqueSources !== 'boolean') throw new TypeError('startingTechniqueSources must be a boolean.');
    const balancePolicies = {};
    const formulaVariableSchema = new Map();
    const utilityDestinations = new Map();
    const summonTemplates = new Map();
    const actors = contexts.map(context => {
        for (const [name, values, catalog] of [
            ['destinations', context.utilityContext?.destinations || [], utilityDestinations],
            ['summonTemplates', context.utilityContext?.summonTemplates || [], summonTemplates]
        ]) for (const value of values) {
            if (!value?.id) throw new Error(`Technique utility ${name} requires canonical IDs.`);
            if (catalog.has(value.id) && JSON.stringify(catalog.get(value.id)) !== JSON.stringify(value)) throw new Error(`Technique utility ${name} has conflicting facts for ${value.id}.`);
            catalog.set(value.id, clone(value));
        }
        const authoring = context.balanceAuthoring;
        const policy = pick(authoring, ['policyVersion', 'recipes', 'improvementSteps']);
        const digest = authoring.policyDigest;
        if (typeof digest !== 'string' || !digest) throw new Error('Technique authoring policy requires its digest.');
        if (Object.hasOwn(balancePolicies, digest) && JSON.stringify(balancePolicies[digest]) !== JSON.stringify(policy)) {
            throw new Error(`Technique authoring policy ${digest} has conflicting prompt definitions.`);
        }
        balancePolicies[digest] = policy;
        const seenVariables = new Set();
        const formulaVariables = Object.fromEntries(context.formulaVariables.map(variable => {
            const definition = pick(variable, ['key', 'kind', 'name']);
            if (!FormulaVariables.isCanonical(variable.key) || FormulaVariables.keyFor(definition) !== variable.key) {
                throw new Error(`Technique formula variable ${variable.key} has an inconsistent canonical definition.`);
            }
            if (seenVariables.has(variable.key)) {
                throw new Error(`Technique formula variable ${variable.key} is duplicated for ${context.actorName}.`);
            }
            if (typeof variable.value !== 'number' || !Number.isFinite(variable.value)) {
                throw new Error(`Technique formula variable ${variable.key} for ${context.actorName} requires a finite value.`);
            }
            seenVariables.add(variable.key);
            if (formulaVariableSchema.has(variable.key)
                && JSON.stringify(formulaVariableSchema.get(variable.key)) !== JSON.stringify(definition)) {
                throw new Error(`Technique formula variable ${variable.key} has conflicting definitions across actors.`);
            }
            formulaVariableSchema.set(variable.key, definition);
            return [variable.key, variable.value];
        }));
        return {
            actorId: context.actorId,
            actorName: context.actorName,
            chargeItems: clone(context.chargeItems || []),
            weaponItems: clone(context.weaponItems || []),
            utilityContext: {
                ...(!startingTechniqueSources ? { summonActors: clone(context.utilityContext?.summonActors || []) } : {}),
                deadTargets: clone(context.utilityContext?.deadTargets || [])
            },
            formulaVariables,
            balanceAuthoring: {
                policyDigest: digest,
                resourceProfiles: clone(authoring.resourceProfiles)
            },
            disciplineAccess: clone(context.disciplineAccess),
            techniques: startingTechniqueSources ? renderStartingTechniqueSources(context.techniques) : context.techniques.map(compactTechnique)
        };
    });
    return { balancePolicies, formulaVariableSchema: [...formulaVariableSchema.values()], utilityCatalog: { destinations: [...utilityDestinations.values()], summonTemplates: [...summonTemplates.values()] }, actors };
}

function compactTechniqueActorFacts(actor, { includeFormulaFacts = true } = {}) {
    if (typeof includeFormulaFacts !== 'boolean') throw new TypeError('includeFormulaFacts must be a boolean.');
    return {
        ...pick(actor, ['id', 'name', 'class', 'race', 'description', 'health', 'maxHealth', 'isDead', 'isDisabled']),
        ...(includeFormulaFacts ? pick(actor, ['level', 'skills', 'attributes']) : {}),
        abilities: actor.abilities.map(ability => ({
            ...pick(ability, ['id', 'name', 'description', 'type', 'level']),
            ...(Array.isArray(ability.statusEffects) ? { statusEffects: ability.statusEffects.map(effect =>
                pick(effect, ['id', 'name', 'description', 'duration', 'attributes', 'skills', 'maxHealthPercent', 'techniqueGrants'])) } : {})
        })),
        ...(Array.isArray(actor.statusEffects) ? { statusEffects: actor.statusEffects.map(effect =>
            pick(effect, ['id', 'name', 'description', 'duration', 'attributes', 'skills', 'maxHealthPercent', 'techniqueGrants'])) } : {}),
        needBars: actor.needBars.map(bar => pick(bar, ['id', 'name', 'value', 'min', 'max', 'paymentDirection']))
    };
}

function compactTechniqueCatalogue(definitions) {
    return definitions.map(definition => {
        const revision = definition.revisions.at(-1);
        if (!revision) throw new Error(`Technique catalogue definition ${definition.id} has no revision.`);
        return {
            ...pick(definition, ['id', 'disciplineId', 'name', 'description', 'semanticKey', 'aliases']),
            revisions: [compactMechanics(revision)]
        };
    });
}

module.exports = { compactTechniquePromptContext, compactTechniqueActorFacts, compactTechniqueCatalogue, renderStartingTechniqueSources };
