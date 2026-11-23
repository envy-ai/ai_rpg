'use strict';

const { escapeXmlText } = require('./nunjucks_filters.js');

const cleanText = value => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';

function appliedStatusRows(effects = []) {
    if (effects == null) return [];
    if (!Array.isArray(effects)) throw new TypeError('Applied statuses must be an array.');
    const rows = [];
    for (const effect of effects) {
        if (!effect || effect.duration === 0 || /^[+-]?0+$/.test(cleanText(effect.duration))) continue;
        const id = typeof effect.id === 'string' ? effect.id.trim() : '';
        const name = cleanText(effect.name);
        const description = typeof effect === 'string' ? cleanText(effect)
            : cleanText(effect.shortDescription) || cleanText(effect.description);
        if (!name && !description) continue;
        rows.push({
            identity: id ? `id:${id}` : name ? `name:${name}` : `description:${description}`,
            value: { name, description },
            text: `* ${escapeXmlText(name && description ? `${name}: ${description}` : name || description)}`
        });
    }
    return rows;
}

function renderAppliedStatusMarkdown(effects) {
    return appliedStatusRows(effects).map(row => row.text).join('\n');
}

module.exports = { appliedStatusRows, renderAppliedStatusMarkdown };
