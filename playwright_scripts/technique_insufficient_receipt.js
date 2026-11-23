'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
    const chat = fs.readFileSync(path.join(__dirname, '../public/js/chat.js'), 'utf8');
    const start = chat.indexOf('    buildTechniqueResultDetailsHtml(record) {');
    const end = chat.indexOf('    appendTurnDiffDrawer(', start);
    assert.ok(start >= 0 && end > start, 'native receipt renderer must be present');
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent('<main></main>');
        const result = await page.evaluate(source => {
            const renderer = new Function(`return ({ ${source}, escapeHtml(value) { const node = document.createElement('div'); node.textContent = value; return node.innerHTML; } });`)();
            const base = { success: false, operationId: 'use-1', costs: [], checks: [], effects: [], techniqueChanges: [] };
            const insufficient = { ...base, costOutcome: 'none', failure: { kind: 'insufficient_resources', resources: [
                { key: 'need:mana<script>', costOutcome: 'normal', amount: 130, value: 90, direction: 'decrease' }
            ] } };
            const before = JSON.stringify(insufficient);
            document.querySelector('main').innerHTML = renderer.buildTechniqueResultDetailsHtml({ kind: 'technique-used', techniqueReceipt: insufficient });
            const result = { text: document.querySelector('main').innerText, html: document.querySelector('main').innerHTML,
                scripts: document.querySelectorAll('main script').length, before, after: JSON.stringify(insufficient) };
            document.querySelector('main').innerHTML = renderer.buildTechniqueResultDetailsHtml({ kind: 'technique-used', techniqueReceipt: { ...base, costOutcome: 'failure' } });
            result.paidText = document.querySelector('main').innerText;
            return result;
        }, chat.slice(start, end));
        assert.match(result.text, /Outcome:\s*Failed\. No costs charged\./);
        assert.match(result.text, /No checks, effects or learning occurred\./);
        assert.match(result.text, /Insufficient need:mana<script> for normal costs: requires 130, current 90/);
        assert.match(result.text, /No resources charged\./);
        assert.doesNotMatch(result.text, /Normal costs charged\./);
        assert.match(result.html, /need:mana&lt;script&gt;/);
        assert.equal(result.scripts, 0);
        assert.equal(result.before, result.after);
        assert.match(result.paidText, /Outcome:\s*Failed\. Failure costs charged\./);
        process.stdout.write('Insufficient and paid-failure receipt details rendered correctly.\n');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
