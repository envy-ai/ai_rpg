const Utils = require('./Utils.js');
const { sanitizeLiveSlopText } = require('./LiveDeslop.js');

function tokenizeSlopText(text) {
    if (typeof text !== 'string') {
        return [];
    }
    const trimmed = text.trim();
    return trimmed ? (trimmed.toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) || []) : [];
}

function countNormalizedNgramOccurrences(tokens, ngramTokens) {
    if (!Array.isArray(tokens) || !Array.isArray(ngramTokens)) {
        throw new TypeError('Ngram counting requires token arrays.');
    }
    if (!ngramTokens.length || tokens.length < ngramTokens.length) {
        return 0;
    }
    let count = 0;
    for (let i = 0; i <= tokens.length - ngramTokens.length; i += 1) {
        let matched = true;
        for (let j = 0; j < ngramTokens.length; j += 1) {
            if (tokens[i + j] !== ngramTokens[j]) {
                matched = false;
                break;
            }
        }
        if (matched) count += 1;
    }
    return count;
}

function countBoundaryNgramOccurrences(historyTokens, currentTokens, ngramTokens) {
    const length = ngramTokens.length;
    if (!length || !historyTokens.length || !currentTokens.length) return 0;
    let count = 0;
    const firstStart = Math.max(0, historyTokens.length - length + 1);
    for (let start = firstStart; start < historyTokens.length; start += 1) {
        const currentLength = length - (historyTokens.length - start);
        if (currentLength > currentTokens.length) continue;
        let matched = true;
        for (let index = 0; index < length; index += 1) {
            const combinedIndex = start + index;
            const token = combinedIndex < historyTokens.length
                ? historyTokens[combinedIndex]
                : currentTokens[combinedIndex - historyTokens.length];
            if (token !== ngramTokens[index]) {
                matched = false;
                break;
            }
        }
        if (matched) count += 1;
    }
    return count;
}

function prepareSlopHistorySnapshot({ historySegments, npcNameStopwords, ngramEntries, includeNgrams = true }) {
    if (!Array.isArray(historySegments) || historySegments.some(segment => typeof segment !== 'string')) {
        throw new TypeError('Slop history snapshot requires string history segments.');
    }
    if (!Array.isArray(npcNameStopwords) || npcNameStopwords.some(word => typeof word !== 'string')) {
        throw new TypeError('Slop history snapshot requires NPC-name stopwords as strings.');
    }
    if (!Array.isArray(ngramEntries) || ngramEntries.some(entry =>
        !entry || typeof entry.normalizedNgram !== 'string' || !Array.isArray(entry.normalizedTokens))) {
        throw new TypeError('Slop history snapshot requires normalized ngram entries.');
    }
    const sanitizedSegments = historySegments.map(segment => sanitizeLiveSlopText(segment).trim()).filter(Boolean);
    const historyText = sanitizedSegments.join('\n\n');
    const wordTokens = tokenizeSlopText(historyText);
    const regexWordTotal = tokenizeSlopText(historyText.replace(/\*/g, '')).length;
    const wordCounts = new Map();
    for (const token of wordTokens) wordCounts.set(token, (wordCounts.get(token) || 0) + 1);
    const stopwordSet = new Set(npcNameStopwords);
    const ngramTokens = includeNgrams
        ? Utils.normalizeKgramTokens(historyText, { npcNameStopwords: stopwordSet })
        : [];
    const ngramCounts = new Map();
    if (includeNgrams) {
        for (const entry of ngramEntries) {
            ngramCounts.set(entry.normalizedNgram,
                countNormalizedNgramOccurrences(ngramTokens, entry.normalizedTokens));
        }
    }
    return {
        historyText,
        wordCounts,
        wordTotal: wordTokens.length,
        regexWordTotal,
        ngramTokens,
        ngramCounts,
        npcNameStopwords: stopwordSet
    };
}

class LiveSlopDraftAccumulator {
    constructor({ npcNameStopwords, ngramEntries, includeNgrams = true }) {
        if (!(npcNameStopwords instanceof Set) || !Array.isArray(ngramEntries)) {
            throw new TypeError('Live slop draft accumulation requires NPC-name stopwords and ngram entries.');
        }
        this.npcNameStopwords = npcNameStopwords;
        this.includeNgrams = includeNgrams;
        this.ngramEntries = includeNgrams ? ngramEntries : [];
        this.prose = '';
        this.wordCounts = new Map();
        this.wordTotal = 0;
        this.ngramTokens = [];
        this.ngramCounts = new Map(this.ngramEntries.map(entry => [entry.normalizedNgram, 0]));
    }

    update(prose) {
        if (typeof prose !== 'string') {
            throw new TypeError('Live slop draft accumulation requires string prose.');
        }
        if (prose === this.prose) return this;
        const suffix = prose.startsWith(this.prose) ? prose.slice(this.prose.length) : null;
        const joinsUnfinishedWord = suffix
            && /[a-z0-9']$/.test(this.prose.toLowerCase())
            && /^[a-z0-9']/.test(suffix.toLowerCase());
        if (suffix === null || joinsUnfinishedWord) {
            this.wordCounts = new Map();
            const words = tokenizeSlopText(prose);
            this.wordTotal = words.length;
            for (const token of words) this.wordCounts.set(token, (this.wordCounts.get(token) || 0) + 1);
            if (this.includeNgrams) {
                this.ngramTokens = Utils.normalizeKgramTokens(prose, { npcNameStopwords: this.npcNameStopwords });
                this.ngramCounts = new Map(this.ngramEntries.map(entry => [
                    entry.normalizedNgram,
                    countNormalizedNgramOccurrences(this.ngramTokens, entry.normalizedTokens)
                ]));
            }
        } else {
            const words = tokenizeSlopText(suffix);
            this.wordTotal += words.length;
            for (const token of words) this.wordCounts.set(token, (this.wordCounts.get(token) || 0) + 1);
            if (this.includeNgrams) {
                const previousNgramLength = this.ngramTokens.length;
                const addedTokens = Utils.normalizeKgramTokens(suffix, { npcNameStopwords: this.npcNameStopwords });
                this.ngramTokens.push(...addedTokens);
                for (const entry of this.ngramEntries) {
                    const length = entry.normalizedTokens.length;
                    const firstStart = Math.max(0, previousNgramLength - length + 1);
                    let addedCount = 0;
                    for (let start = firstStart; start <= this.ngramTokens.length - length; start += 1) {
                        let matched = true;
                        for (let index = 0; index < length; index += 1) {
                            if (this.ngramTokens[start + index] !== entry.normalizedTokens[index]) {
                                matched = false;
                                break;
                            }
                        }
                        if (matched) addedCount += 1;
                    }
                    if (addedCount) this.ngramCounts.set(entry.normalizedNgram,
                        this.ngramCounts.get(entry.normalizedNgram) + addedCount);
                }
            }
        }
        this.prose = prose;
        return this;
    }
}

module.exports = {
    tokenizeSlopText,
    countNormalizedNgramOccurrences,
    countBoundaryNgramOccurrences,
    prepareSlopHistorySnapshot,
    LiveSlopDraftAccumulator
};
