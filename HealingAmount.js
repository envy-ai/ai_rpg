'use strict';
/** Native narrative healing magnitude calculation, shared with guaranteed favors. */
module.exports = function estimateHealingAmount(magnitude, actor) {
    const max = Number(actor.maxHealth) || 10;
    switch ((magnitude || '').toLowerCase()) {
        case 'all': return Math.max(1, max);
        case 'large': return Math.max(1, Math.round(max * 0.75));
        case 'medium': return Math.max(1, Math.round(max * 0.5));
        default: return Math.max(1, Math.round(max * 0.25));
    }
};
