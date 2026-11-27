'use strict';

const OPEN_TAG = '<think>';
const CLOSE_TAG = '</think>';

function filterModelThinkTags(text) {
    if (typeof text !== 'string') throw new TypeError('Model think-tag filtering requires text.');
    const parts = [];
    const pairedBlocks = [];
    let openAt = null;
    let cursor = 0;
    for (const match of text.matchAll(/<\/?think>/gi)) {
        if (match[0][1] !== '/') {
            openAt ??= match.index;
            continue;
        }
        const end = match.index + match[0].length;
        parts.push(text.slice(cursor, openAt ?? match.index));
        if (openAt !== null) pairedBlocks.push(text.slice(openAt, end));
        cursor = end;
        openAt = null;
    }
    return {
        text: parts.length ? parts.join('') + text.slice(cursor) : text,
        pairedBlocks,
        hadClosingTag: parts.length > 0
    };
}

/** Only a trailing partial delimiter is held across preview fragments. */
class ModelThinkTagPreview {
    #pending = '';

    push(delta, { replace = false } = {}) {
        const text = (replace ? '' : this.#pending) + delta;
        this.#pending = '';
        const lastBracket = text.lastIndexOf('<');
        let printable = text;
        if (lastBracket !== -1 && text.length - lastBracket < CLOSE_TAG.length) {
            const suffix = text.slice(lastBracket).toLowerCase();
            if ((suffix.length < OPEN_TAG.length && OPEN_TAG.startsWith(suffix))
                || CLOSE_TAG.startsWith(suffix)) {
                this.#pending = text.slice(lastBracket);
                printable = text.slice(0, lastBracket);
            }
        }
        let hadClosingTag = false;
        printable = printable.replace(/<\/?think>/gi, tag => {
            if (tag[1] === '/') hadClosingTag = true;
            return '';
        });
        return { text: printable, hadClosingTag };
    }

    finish() {
        const pending = this.#pending;
        this.#pending = '';
        return pending;
    }
}

module.exports = { filterModelThinkTags, ModelThinkTagPreview };
