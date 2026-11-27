'use strict';

const BASE_END = '[[[AI_RPG_INTERNAL_BASE_CONTEXT_END_V1]]]';
const SOURCE = Symbol('native base-context source');

/** Native render adapter: the turn owner stores bytes; task DTOs stay task-local. */
class BaseContextMaterializer {
    constructor({ getOwner, buildContext, prepareSelection, renderSnapshot,
        captureBaseline, refreshTaskContext, resolveSystemPrefix }) {
        for (const [name, callback] of Object.entries({ getOwner, buildContext, prepareSelection,
            renderSnapshot, captureBaseline, refreshTaskContext, resolveSystemPrefix })) {
            if (typeof callback !== 'function') throw new TypeError(`BaseContextMaterializer requires ${name}().`);
        }
        Object.assign(this, { getOwner, buildContext, prepareSelection, renderSnapshot,
            captureBaseline, refreshTaskContext, resolveSystemPrefix });
        this.snapshot = null;
    }

    reset() { this.snapshot = null; }

    beginTurn(turnToken, { itemFamilySummaryOnly = false } = {}) {
        const owner = this.getOwner();
        if (!owner) throw new Error('Turn admission requires an installed prompt-context runtime.');
        if (owner.turnToken === turnToken) {
            if (!this.snapshot || this.snapshot.runtimeGeneration !== owner.runtimeGeneration) {
                throw new Error('The admitted turn has no matching frozen base DTO.');
            }
            return owner.compose();
        }
        const context = this.buildContext({ locationOverride: null });
        if (itemFamilySummaryOnly) context.itemFamilySummaryOnly = true;
        const selection = this.prepareSelection(context);
        // The native renderer supplies a private marker at the actual boundary,
        // allowing literal marker-like source text to remain ordinary text.
        const rendered = this.renderSnapshot(context);
        if (!rendered || typeof rendered.systemPrompt !== 'string'
            || typeof rendered.generationPrefix !== 'string') {
            throw new Error('Native base capture must return systemPrompt and generationPrefix.');
        }
        const baselineCoverage = this.captureBaseline(context);
        owner.installEpoch({ turnToken, core: rendered, baselineCoverage });
        this.snapshot = {
            runtimeGeneration: owner.runtimeGeneration,
            turnToken,
            context,
            corePrefix: rendered.generationPrefix,
            systemPrefix: this.resolveSystemPrefix('external-task'),
            selection
        };
        return owner.compose();
    }

    prepare(options = {}) {
        const owner = this.getOwner();
        const snapshot = this.snapshot;
        if (!snapshot || owner?.turnToken === null || owner?.turnToken === undefined) {
            return this.buildContext(options);
        }
        if (owner.runtimeGeneration !== snapshot.runtimeGeneration || owner.turnToken !== snapshot.turnToken) {
            throw new Error('The frozen base DTO does not belong to the installed prompt-context turn.');
        }
        const taskContext = this.refreshTaskContext(snapshot.context, options);
        if (!taskContext || typeof taskContext !== 'object' || typeof taskContext.then === 'function') {
            throw new TypeError('Native task context refresh must return a synchronous context object.');
        }
        return { ...taskContext, frozenBaseContext: owner.compose(),
            [SOURCE]: { options, context: taskContext, itemFamilySummaryOnly: snapshot.context.itemFamilySummaryOnly === true } };
    }

    selectFrozen(candidate, promptType, systemPrefix) {
        if (!candidate) return null;
        const owner = this.getOwner();
        if (candidate.runtimeGeneration !== owner?.runtimeGeneration) {
            throw new Error('The rendered base belongs to a replaced world runtime.');
        }
        if (typeof promptType !== 'string') throw new TypeError('A frozen base consumer requires its native promptType.');
        // Preserve native self-exclusion and SYSTEM-role contracts. These are
        // declared noncanonical variants, not failed canonical cache attempts.
        if (promptType.includes('main-quest-') || promptType === 'tonal-scale-evaluation'
            || promptType === 'plot-analysis' || systemPrefix !== this.snapshot?.systemPrefix) {
            return null;
        }
        return owner.compose();
    }

    materialize({ messages, baseContext = null }) {
        if (!Array.isArray(messages)) throw new TypeError('Base materialization requires messages.');
        const owner = this.getOwner();
        const snapshot = this.snapshot;
        if (baseContext && baseContext.runtimeGeneration !== owner?.runtimeGeneration) {
            throw new Error('A queued base-context request belongs to a replaced world runtime.');
        }
        if (!snapshot || owner?.turnToken === null || owner?.turnToken === undefined) return null;
        const latest = owner.compose();
        let matched = -1;
        let oldPrefix = '';
        for (let index = 0; index < messages.length; index += 1) {
            const message = messages[index];
            if (message?.role !== 'user' || typeof message.content !== 'string') continue;
            const content = message.content;
            // Metadata is retained across queue waits and retries. Existing
            // native callers are recognized by their exact installed core.
            const suppliedPrefix = baseContext?.generationPrefix;
            const known = typeof suppliedPrefix === 'string' && content.startsWith(suppliedPrefix);
            if (!known && !content.startsWith(`${snapshot.corePrefix}<contextUpdate>\n`)) continue;
            const end = known ? suppliedPrefix.length
                : content.indexOf(`\n</contextUpdate>\n${BASE_END}`, snapshot.corePrefix.length);
            if (end < 0) throw new Error('The native shared base is missing its terminal update envelope and marker.');
            const prefix = known ? suppliedPrefix
                : content.slice(0, end + `\n</contextUpdate>\n${BASE_END}`.length);
            if (matched !== -1) throw new Error('A request contains more than one native shared base.');
            matched = index;
            oldPrefix = prefix;
        }
        if (matched === -1) return null;
        const currentMessages = messages.map((message, index) => index === matched
            ? { ...message, content: latest.generationPrefix + message.content.slice(oldPrefix.length) }
            : { ...message });
        for (let index = 0; index < currentMessages.length; index += 1) {
            if (currentMessages[index].role === 'system') {
                // Preserve additional native SYSTEM messages; only replace the
                // known canonical one rather than merging policy variants.
                if (messages[index].content === (baseContext?.systemPrompt || latest.systemPrompt)) {
                    currentMessages[index] = { ...currentMessages[index], content: latest.systemPrompt };
                }
            }
        }
        return { messages: currentMessages, baseContext: latest };
    }
}

Object.defineProperty(BaseContextMaterializer, 'SOURCE', { value: SOURCE });

module.exports = BaseContextMaterializer;
