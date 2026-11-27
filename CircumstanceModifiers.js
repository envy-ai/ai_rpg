'use strict';

const argumentError = message => new TypeError(message);

const normalizeOptionalInteger = (value, { functionName, fieldName, invalidArgument = argumentError } = {}) => {
    if (value === null || value === undefined || value === '') {
        return null;
    }
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) {
        throw invalidArgument(`${functionName} "${fieldName}" must be an integer when provided.`);
    }
    return numeric;
};

const normalizeCircumstanceModifiers = (value, {
    functionName,
    fieldName,
    invertAmount = false,
    enforceStandardRange = true,
    invalidArgument = argumentError
} = {}) => {
    const entries = (() => {
        if (value === null || value === undefined) {
            return [];
        }
        if (Array.isArray(value)) {
            return value;
        }
        if (typeof value === 'object') {
            return [value];
        }
        throw invalidArgument(`${functionName} "${fieldName}" must be an array of modifier objects.`);
    })();

    return entries.map((entry, index) => {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            throw invalidArgument(`${functionName} "${fieldName}[${index}]" must be an object.`);
        }
        const amount = normalizeOptionalInteger(entry.amount, {
            functionName,
            fieldName: `${fieldName}[${index}].amount`, invalidArgument
        });
        if (amount === null) {
            throw invalidArgument(`${functionName} "${fieldName}[${index}].amount" is required.`);
        }
        if (enforceStandardRange && (amount < -10 || amount > 10)) {
            throw invalidArgument(`${functionName} "${fieldName}[${index}].amount" must be between -10 and 10.`);
        }
        const reason = typeof entry.reason === 'string' ? entry.reason.trim() : '';
        return {
            amount: invertAmount ? -amount : amount,
            reason: reason && reason.toLowerCase() !== 'n/a' ? reason : null
        };
    });
};

function normalizeAttackCircumstances(modifiers, functionName, invalidArgument) {
    return normalizeCircumstanceModifiers(modifiers?.attackerCircumstanceModifier
        ?? modifiers?.attackerCircumstanceModifiers, {
        functionName, fieldName: 'circumstanceModifiers.attackerCircumstanceModifier', invalidArgument
    }).concat(normalizeCircumstanceModifiers(modifiers?.defenderCircumstanceModifier
        ?? modifiers?.defenderCircumstanceModifiers, {
        functionName, fieldName: 'circumstanceModifiers.defenderCircumstanceModifier', invertAmount: true, invalidArgument
    }));
}

module.exports = { normalizeAttackCircumstances, normalizeCircumstanceModifiers, normalizeOptionalInteger };
