(function () {
    'use strict';
    const BASE = '/api/item-families/migration';
    let bridge = null;
    let draft = null;
    let savedDraft = null;
    let busy = false;
    let requestSerial = 0;
    let statusMessage = '';
    let statusType = '';
    let needsRefresh = false;
    let phase = 'items';
    let itemPageIds = [];
    let artPageKeys = new Set();
    let editingArtKeys = new Set();
    let notice = null;
    let discardNotice = null;
    let auditSkippedItems = [];
    const notifiedSkipSets = new Set();
    const enabled = () => window.itemFamilyCapabilities?.migrationReview === true;
    const clone = value => structuredClone(value);
    const artKey = value => JSON.stringify([value.familyName, value.rarity]);
    const requiresChoice = group => group.requiresKeeperChoice !== false;
    const undecided = group => requiresChoice(group) && !group.allLocked && !group.keeperThingId;
    const reviewOpen = () => Boolean(bridge.state()?.migration && !bridge.modal.hidden);
    const node = (tag, className = '', text) => {
        const result = document.createElement(tag); result.className = className;
        if (text !== undefined) result.textContent = String(text);
        return result;
    };
    function validateDraft(value) {
        if (!value?.id || !Array.isArray(value.groups)) throw new Error('The migration response is missing its durable draft or cohort list.');
    }
    function recordSkippedAudit(result) {
        auditSkippedItems = result.skippedItems || [];
        if (result.required || !auditSkippedItems.length) return;
        const fingerprint = JSON.stringify(auditSkippedItems.map(item =>
            JSON.stringify([item.thingId, item.kind, item.field, item.reason])).sort());
        if (notifiedSkipSets.has(fingerprint)) return;
        window.AIRPG_PAGE_FEEDBACK.notify(`${auditSkippedItems.length} legacy ${auditSkippedItems.length === 1 ? 'item' : 'items'} left unchanged; review continues.`, 'warning');
        notifiedSkipSets.add(fingerprint);
    }
    function skippedDetails(root, open) {
        const skipped = draft?.source ? draft.source.skippedMembers || [] : auditSkippedItems;
        if (!skipped.length) return;
        const details = node('details'); details.dataset.skippedItems = 'true'; details.open = open;
        details.append(node('summary', '', `${skipped.length} legacy ${skipped.length === 1 ? 'item' : 'items'} left unchanged`));
        const list = node('ul');
        for (const item of skipped) {
            const name = item.name ?? item.thing?.name;
            const label = typeof name === 'string' && name.trim() ? `${name} (${item.thingId})` : item.thingId;
            list.append(node('li', '', `${label} · ${item.field}: ${item.reason}${item.fix ? ` ${item.fix}` : ''}`));
        }
        details.append(list); root.append(details);
    }
    function dirtyChoices() {
        const result = { keepers: [], locks: [], art: [] };
        if (!draft || !savedDraft) return result;
        const savedGroups = new Map(savedDraft.groups.map(group => [group.groupId, group]));
        for (const group of draft.groups) {
            const saved = savedGroups.get(group.groupId);
            if (!saved) throw new Error(`The local cohort ${group.groupId} is absent from the saved review. Refresh the review before saving.`);
            if ((group.keeperThingId || null) !== (saved.keeperThingId || null)) result.keepers.push({ groupId: group.groupId, keeperThingId: group.keeperThingId || null });
            const members = new Map(saved.members.map(member => [member.thingId, member]));
            for (const member of group.members) {
                if (member.locked !== members.get(member.thingId)?.locked) result.locks.push({ thingId: member.thingId, locked: member.locked });
            }
        }
        const savedArt = new Map((savedDraft.artConflicts || []).map(conflict => [artKey(conflict), conflict.selectedImageId || null]));
        for (const conflict of draft.artConflicts || []) {
            if ((conflict.selectedImageId || null) !== savedArt.get(artKey(conflict))) result.art.push({ familyName: conflict.familyName, rarity: conflict.rarity, imageId: conflict.selectedImageId });
        }
        return result;
    }
    const dirtyCount = () => Object.values(dirtyChoices()).reduce((total, rows) => total + rows.length, 0);
    async function request(path = '', { method = 'GET', body } = {}) {
        const generation = requestSerial;
        const response = await fetch(BASE + path, { method, ...(body !== undefined ? {
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
        } : {}) });
        const result = await response.json();
        if (generation !== requestSerial) {
            const error = new Error('The active game changed during migration review. Local choices are preserved; refresh the review explicitly before saving them.');
            error.code = 'ITEM_MIGRATION_STALE_DRAFT'; throw error;
        }
        if (!response.ok || !result.success) {
            const error = new Error([result.error || `Migration request failed (${response.status}).`, result.field && `Field: ${result.field}`, result.fix].filter(Boolean).join('\n'));
            error.code = result.code;
            const stack = result.stack || error.stack;
            error.stack = stack?.includes(error.message) ? stack : [error.message, stack].filter(Boolean).join('\n\n');
            throw error;
        }
        return result;
    }
    function render() {
        const state = bridge.state();
        if (!state?.migration) return;
        const focused = document.activeElement?.closest('.thing-stack-combiner-card');
        const focusedGroup = focused?.closest('.thing-family-migration__group');
        state.groups = draft.groups;
        state.index = state.groups.length;
        state.busy = busy;
        bridge.render();
        if (focused && !focused.isConnected) {
            const replacement = [...bridge.modal.querySelectorAll('.thing-stack-combiner-card')].find(card => {
                const group = card.closest('.thing-family-migration__group');
                return card.dataset.thingId === focused.dataset.thingId && group?.dataset.groupId === focusedGroup?.dataset.groupId
                    && group?.dataset.familyName === focusedGroup?.dataset.familyName && group?.dataset.rarity === focusedGroup?.dataset.rarity;
            });
            replacement?.focus({ preventScroll: true });
        }
    }
    function acceptDraft(value) {
        validateDraft(value);
        savedDraft = clone(value); draft = clone(value);
    }
    function initialPage() {
        itemPageIds = draft.groups.filter(undecided).map(group => group.groupId);
        artPageKeys = new Set((draft.artConflicts || []).filter(conflict => !conflict.selectedImageId).map(artKey));
        editingArtKeys.clear();
        phase = itemPageIds.length ? 'items' : artPageKeys.size ? 'art' : 'final';
    }
    function presentDraft() {
        bridge.modal.classList.add('thing-stack-combiner-modal--migration');
        const actions = bridge.modal.querySelector('.thing-stack-combiner-modal__actions');
        actions.classList.add('modal__footer');
        bridge.modal.querySelector('.thing-stack-combiner-modal__dialog').append(actions);
        bridge.open({ groups: [], migration: true });
        render();
    }
    async function run(action, pending) {
        if (busy) return false;
        busy = true; statusMessage = pending; statusType = 'pending'; render();
        try { await action(); return true; }
        catch (error) {
            statusMessage = error.message; statusType = 'error';
            if (error.code === 'ITEM_MIGRATION_STALE_DRAFT') needsRefresh = true;
            window.AIRPG_PAGE_FEEDBACK.showError(error);
            return false;
        } finally { busy = false; render(); }
    }
    async function flushChoices() {
        const choices = dirtyChoices();
        if (!Object.values(choices).some(rows => rows.length)) return;
        const result = await request('/draft/choices', { method: 'POST', body: {
            draftId: savedDraft.id, sourceFingerprint: savedDraft.sourceFingerprint, ...choices
        } });
        acceptDraft(result.draft);
        needsRefresh = false;
        statusMessage = 'Choices saved together to the review draft.'; statusType = '';
    }
    function localChanged(message) {
        statusMessage = message; statusType = ''; render();
    }
    function choose(groupId, thingId) {
        if (busy) return;
        const group = draft.groups.find(value => value.groupId === groupId);
        if (!group || !requiresChoice(group) || !group.members.some(member => member.thingId === thingId && !member.locked)) return;
        group.keeperThingId = thingId;
        localChanged('Keeper choice staged locally. Continue or Save Draft & Close saves the choices together.');
    }
    function lock(thingId, locked) {
        if (busy) return;
        const group = draft.groups.find(value => value.members.some(member => member.thingId === thingId));
        const member = group?.members.find(value => value.thingId === thingId);
        if (!member) throw new Error(`Thing ${thingId} is absent from the working review.`);
        member.locked = locked;
        if (locked && group.keeperThingId === thingId) group.keeperThingId = null;
        group.allLocked = group.members.every(value => value.locked);
        localChanged(locked ? 'Lock staged locally. Choose another unlocked keeper if required.' : 'Unlock staged locally.');
    }
    function chooseArt(familyName, rarity, imageId) {
        if (busy) return;
        const conflict = draft.artConflicts.find(value => value.familyName === familyName && value.rarity === rarity);
        if (!conflict?.choices?.some(choice => choice.imageId === imageId)) throw new Error('Choose an existing artwork card from this review.');
        conflict.selectedImageId = imageId;
        localChanged('Artwork choice staged locally. Continue or Save Draft & Close saves the choices together.');
    }
    function decorateCard(built, item, group) {
        const member = group?.members.find(value => value.thingId === item.id);
        if (!member) return built;
        const card = built.element;
        card.classList.toggle('is-locked', member.locked);
        card.setAttribute('aria-disabled', String(busy));
        if (member.locked) card.setAttribute('aria-description', 'Locked design. Keeper selection is unavailable; use the item menu to unlock it.');
        card.append(node('small', 'thing-family-migration__identity', `${member.thingId} · ${member.holder.label || member.holder.type + ': ' + member.holder.id} · x${item.count ?? 1}`));
        card.append(node('small', 'thing-family-migration__choice', member.locked ? '🔒 Locked — retain this design' : group.keeperThingId === item.id ? 'Keeper design' : 'Unlocked'));
        if (!member.eligibleForPhysicalMerge) card.append(node('small', 'thing-family-migration__identity', member.physicalMergeReason || 'Protected from physical consolidation'));
        if (member.proposedName) card.append(node('small', 'thing-family-migration__proposed', `Proposed: ${member.proposedName}`));
        bridge.lockMenu(card, item, { locked: member.locked, disabled: busy, onToggle: () => lock(item.id, !member.locked) });
        return built;
    }
    function issuesWithin(root, issues) {
        if (!issues?.length) return;
        const list = node('ul', 'thing-family-migration__issues');
        issues.forEach(issue => list.append(node('li', '', `${issue.field}: ${issue.message} ${issue.fix || ''}`)));
        root.append(list);
    }
    function groupSection(group) {
        const section = node('section', 'thing-family-migration__group');
        section.dataset.groupId = group.groupId;
        section.append(node('h3', '', `${group.originalName} · L.${group.level} · ${group.rarity}`));
        if (group.allLocked) section.append(node('p', '', 'All designs locked: rename only. No keeper required.'));
        const cards = node('div', 'thing-stack-combiner-modal__cards'); section.append(cards);
        const view = new window.AIRPG_WIDGETS.CollectionView(cards, { disposeContent: root => window.AIRPG_WIDGETS.ImageFrame.destroyWithin(root) });
        view.render({ items: group.members, keepVisibleWhenEmpty: true, renderItem: member => decorateCard(bridge.card(member.thing, 0, group.keeperThingId, {
            disabled: busy, onSelect: () => choose(group.groupId, member.thingId)
        }), member.thing, group) });
        issuesWithin(section, group.issues);
        return { element: section, dispose: () => view.destroy() };
    }
    function artworkSection(conflict) {
        const key = artKey(conflict);
        const section = node('section', 'thing-family-migration__group thing-family-migration__art-group');
        section.dataset.familyName = conflict.familyName; section.dataset.rarity = conflict.rarity;
        section.append(node('h3', '', `${conflict.familyName} · ${conflict.rarity}`));
        if (conflict.selectedImageId && !artPageKeys.has(key) && !editingArtKeys.has(key)) {
            section.append(node('p', '', 'Artwork choice saved.'));
            const change = node('button', 'button button-secondary', 'Change artwork');
            change.type = 'button'; change.disabled = busy;
            change.addEventListener('click', () => { editingArtKeys.add(key); render(); });
            section.append(change);
            return section;
        }
        section.append(node('p', '', 'Choose one shared image. Existing files remain preserved.'));
        const cards = node('div', 'thing-stack-combiner-modal__cards'); section.append(cards);
        const view = new window.AIRPG_WIDGETS.CollectionView(cards, { disposeContent: root => window.AIRPG_WIDGETS.ImageFrame.destroyWithin(root) });
        view.render({ items: conflict.choices || [], keepVisibleWhenEmpty: true, renderItem: choice => {
            const item = choice.thing || draft.groups.flatMap(group => group.members).find(member => member.thing.imageId === choice.imageId)?.thing;
            if (!item) throw new Error(`Artwork choice ${choice.imageId} is missing its original Thing details.`);
            return bridge.card(item, 0, conflict.selectedImageId === choice.imageId ? item.id : '', {
                disabled: busy, onSelect: () => chooseArt(conflict.familyName, conflict.rarity, choice.imageId)
            });
        } });
        if (editingArtKeys.has(key)) {
            const cancel = node('button', 'button button-secondary', 'Keep saved artwork');
            cancel.type = 'button'; cancel.disabled = busy;
            cancel.addEventListener('click', () => {
                const saved = savedDraft.artConflicts.find(value => artKey(value) === key);
                conflict.selectedImageId = saved?.selectedImageId || null;
                editingArtKeys.delete(key); render();
            });
            section.append(cancel);
        }
        return { element: section, dispose: () => view.destroy() };
    }
    function renderExtras(_group, choiceView) {
        if (!choiceView) throw new Error('The item review needs the updated native stack-combiner view. Refresh the page after the server update.');
        const modal = bridge.modal;
        const remaining = draft.groups.filter(undecided).length;
        const artRemaining = (draft.artConflicts || []).filter(conflict => !conflict.selectedImageId).length;
        const dirty = dirtyCount();
        modal.querySelector('#thingStackCombinerTitle').textContent = 'Review Legacy Item Families';
        modal.querySelector('#thingStackCombinerProgress').textContent = phase === 'items' ? `Items · ${remaining} items left` : phase === 'art' ? `Artwork · ${artRemaining} artwork choices left` : 'Final review';
        const reason = modal.querySelector('#thingStackCombinerReason');
        const skippedOpen = reason.querySelector('details[data-skipped-items]')?.open === true;
        reason.replaceChildren();
        reason.append(node('p', '', phase === 'items'
            ? 'Choose a keeper for each competing design. Lock a design to preserve it under a distinct name. Selections stay local until Continue or Save Draft & Close.'
            : phase === 'art' ? 'Choose shared artwork for the remaining conflicts. Review all choices before saving them together with Continue.'
                : 'Review proposed names and saved decisions before Apply. No live item changes occur before that explicit action. Back allows editing item and artwork choices.'));
        issuesWithin(reason, draft.blockingIssues);
        skippedDetails(reason, skippedOpen);
        if (needsRefresh) {
            reason.append(node('p', '', 'The saved review needs a freshness check. Your local choices remain editable and available for retry. Refresh Review explicitly checks the current draft and retains compatible local choices.'));
            const refresh = node('button', 'button button-secondary', 'Refresh Review'); refresh.type = 'button'; refresh.disabled = busy;
            refresh.addEventListener('click', refreshReview); reason.append(refresh);
        }
        choiceView.root.classList.toggle('thing-family-migration__groups', phase !== 'final');
        if (phase === 'items') {
            const ids = new Set(itemPageIds);
            const groups = draft.groups.filter(group => ids.has(group.groupId));
            choiceView.render({ items: groups, keepVisibleWhenEmpty: true, renderItem: groupSection });
            if (!groups.length) reason.append(node('p', '', 'No competing item designs need a keeper choice. Continue to the next review stage.'));
        } else if (phase === 'art') {
            const active = [], saved = [];
            for (const conflict of draft.artConflicts || []) {
                const key = artKey(conflict);
                (artPageKeys.has(key) || editingArtKeys.has(key) || !conflict.selectedImageId ? active : saved).push(conflict);
            }
            choiceView.render({ items: [...active, ...(saved.length ? [{ savedArtwork: saved }] : [])], keepVisibleWhenEmpty: true, renderItem: entry => {
                if (!entry.savedArtwork) return artworkSection(entry);
                const details = node('details', 'thing-family-migration__group');
                details.append(node('summary', '', `${saved.length} saved artwork choices`));
                saved.forEach(conflict => details.append(artworkSection(conflict)));
                return details;
            } });
        } else {
            const renamed = draft.groups.flatMap(group => group.members.filter(member => member.proposedName).map(member => ({ group, member })));
            choiceView.render({ items: renamed, keepVisibleWhenEmpty: true, renderItem: ({ group, member }) => {
                const row = node('p', 'thing-family-migration__proposed', `${group.originalName} → ${member.proposedName}`);
                row.append(node('small', 'thing-family-migration__identity', ` ${member.thingId}`)); return row;
            } });
            if (!renamed.length) reason.append(node('p', '', 'No distinct names are currently proposed. Prepare Names & Review when required; otherwise review the saved choices before Apply.'));
            reason.append(node('p', '', `${draft.groups.filter(group => requiresChoice(group) && (group.keeperThingId || group.allLocked)).length} item decisions saved · ${(draft.artConflicts || []).filter(conflict => conflict.selectedImageId).length} artwork choices saved.`));
        }
        const next = modal.querySelector('#thingStackCombinerNextBtn');
        next.disabled = busy || (phase === 'items' && remaining > 0) || (phase === 'art' && artRemaining > 0);
        next.textContent = phase === 'final' ? draft.readyToCommit ? 'Apply Reviewed Migration' : 'Prepare Names & Review' : 'Continue';
        const back = modal.querySelector('#thingStackCombinerBackBtn'); back.hidden = phase === 'items'; back.disabled = busy;
        modal.querySelector('#thingStackCombinerClearBtn').hidden = true;
        const discard = modal.querySelector('#thingStackCombinerDiscardBtn'); discard.hidden = false; discard.disabled = busy;
        modal.querySelector('#thingStackCombinerCancelBtn').textContent = 'Save Draft & Close';
        const suffix = dirty ? `${dirty} unsaved changes. Continue or Save Draft & Close saves them together.` : 'Current choices are saved to the review draft.';
        bridge.status([statusMessage, suffix].filter(Boolean).join(' '), statusType);
    }
    function showItemsForReview() {
        phase = 'items'; itemPageIds = draft.groups.filter(requiresChoice).map(group => group.groupId); render();
    }
    function showArt() {
        phase = 'art'; artPageKeys = new Set((draft.artConflicts || []).filter(conflict => !conflict.selectedImageId).map(artKey)); editingArtKeys.clear(); render();
    }
    function back() {
        if (busy) return;
        if (phase === 'final' && draft.artConflicts?.length) showArt();
        else showItemsForReview();
    }
    async function next() {
        if (!reviewOpen() || busy) return;
        if (phase === 'items' && draft.groups.some(undecided)) return;
        if (phase === 'art' && draft.artConflicts.some(conflict => !conflict.selectedImageId)) return;
        const from = phase;
        await run(async () => {
            await flushChoices();
            if (from === 'items') {
                if (draft.groups.some(undecided)) { itemPageIds = draft.groups.filter(undecided).map(group => group.groupId); return; }
                if (draft.artConflicts?.length) showArt(); else phase = 'final';
                return;
            }
            if (from === 'art') { phase = 'final'; editingArtKeys.clear(); return; }
            if (!draft.readyToCommit) {
                const result = await request('/draft/names', { method: 'POST', body: {} });
                acceptDraft(result.draft);
                statusMessage = 'Names prepared. Review them before applying the migration.'; statusType = '';
                if (draft.artConflicts?.some(conflict => !conflict.selectedImageId)) showArt();
                return;
            }
            const result = await request('/draft/commit', { method: 'POST', body: {} });
            if (!result.receipt) throw new Error('Migration committed without its required receipt. Refresh the review before making further changes.');
            draft = null; savedDraft = null; bridge.close(); notice.hidden = true; discardNotice.hidden = true;
            const unmerged = result.receipt.unmergedPartitions?.length || 0;
            if (unmerged) window.AIRPG_PAGE_FEEDBACK.notify(`Migration applied. ${unmerged} stack ${unmerged === 1 ? 'group was' : 'groups were'} kept separate to preserve references.`, 'warning');
            await bridge.refresh();
        }, from === 'final' ? draft.readyToCommit ? 'Validating and applying reviewed migration…' : 'Preparing names in whole-name batches…' : 'Saving all staged choices together…');
    }
    async function saveAndClose() {
        if (busy) return;
        await run(async () => { await flushChoices(); bridge.close(); }, 'Saving staged choices…');
    }
    function reapplyChoices(value, choices) {
        const working = clone(value);
        for (const row of choices.locks) {
            const group = working.groups.find(group => group.members.some(member => member.thingId === row.thingId));
            const member = group?.members.find(member => member.thingId === row.thingId);
            if (!member) throw new Error(`Local lock ${row.thingId} no longer exists in the refreshed review. Your working choices were preserved; resolve this source change explicitly.`);
            member.locked = row.locked;
            if (row.locked && group.keeperThingId === row.thingId) group.keeperThingId = null;
            group.allLocked = group.members.every(member => member.locked);
        }
        for (const row of choices.keepers) {
            const group = working.groups.find(group => group.groupId === row.groupId);
            if (!group || (row.keeperThingId && !group.members.some(member => member.thingId === row.keeperThingId && !member.locked))) throw new Error(`Local keeper ${row.groupId} is incompatible with the refreshed review. Your working choices were preserved; choose an existing unlocked design.`);
            group.keeperThingId = row.keeperThingId;
        }
        for (const row of choices.art) {
            const conflict = working.artConflicts?.find(conflict => artKey(conflict) === artKey(row));
            if (!conflict?.choices.some(choice => choice.imageId === row.imageId)) throw new Error(`Local artwork for ${row.familyName} is absent from the refreshed review. Your working choices were preserved; review the available original artwork explicitly.`);
            conflict.selectedImageId = row.imageId;
        }
        return working;
    }
    async function refreshReview() {
        await run(async () => {
            const pending = dirtyChoices();
            const result = await request('/draft', { method: 'POST', body: {} }); validateDraft(result.draft);
            if (draft && result.draft.id !== draft.id) throw new Error('The current review has a different draft ID. Your local choices were preserved; resolve the changed review explicitly before replacing them.');
            const working = reapplyChoices(result.draft, pending);
            savedDraft = clone(result.draft); draft = working; needsRefresh = false;
            itemPageIds = [...new Set([...itemPageIds, ...draft.groups.filter(undecided).map(group => group.groupId)])];
            for (const conflict of draft.artConflicts || []) if (!conflict.selectedImageId) artPageKeys.add(artKey(conflict));
            statusMessage = 'Review refreshed. Compatible local choices remain staged.'; statusType = '';
        }, 'Checking the current review while preserving local choices…');
    }
    async function open() {
        if (!enabled() || busy || reviewOpen()) return;
        if (draft && savedDraft) { presentDraft(); return; }
        await run(async () => {
            let result;
            try { result = await request('/draft', { method: 'POST', body: {} }); }
            catch (error) {
                if (draft) { acceptDraft(draft); initialPage(); presentDraft(); }
                throw error;
            }
            acceptDraft(result.draft); initialPage(); needsRefresh = false;
            discardNotice.hidden = false; presentDraft();
            statusMessage = ''; statusType = '';
        }, 'Opening saved migration review…');
    }
    async function discardAndRestart() {
        if (busy || !draft) return;
        const generation = requestSerial;
        const reviewedDraft = { draftId: savedDraft.id, sourceFingerprint: savedDraft.sourceFingerprint };
        const dialog = node('dialog', 'modal__dialog thing-family-discard-confirm');
        dialog.setAttribute('aria-labelledby', 'thingFamilyDiscardConfirmTitle');
        dialog.append(node('h2', '', 'Discard saved item review?')); dialog.firstElementChild.id = 'thingFamilyDiscardConfirmTitle';
        dialog.append(node('p', '', 'This discards saved and local keeper choices, locks, proposed names and artwork choices. Live items and saves stay unchanged. A new review uses the current items.'));
        const form = node('form', 'modal__actions'); form.method = 'dialog';
        const cancel = node('button', 'button button-secondary', 'Keep Review'); cancel.value = 'cancel'; cancel.type = 'submit';
        const confirm = node('button', 'button button-primary', 'Discard & Start New'); confirm.value = 'discard'; confirm.type = 'submit';
        form.append(cancel, confirm); dialog.append(form); document.body.append(dialog);
        const lifecycle = new window.AIRPG_WIDGETS.NativeDialog(dialog, { removeOnClose: true }); lifecycle.open({ initialFocus: cancel }); await lifecycle.whenClosed();
        if (dialog.returnValue !== 'discard') return;
        if (generation !== requestSerial || savedDraft?.id !== reviewedDraft.draftId || savedDraft?.sourceFingerprint !== reviewedDraft.sourceFingerprint) {
            window.AIRPG_PAGE_FEEDBACK.showError(new Error('The active game or reviewed draft changed while confirmation was open. Reopen its review before discarding; no draft was changed.')); return;
        }
        await run(async () => {
            await request('/draft', { method: 'DELETE', body: reviewedDraft });
            draft = null; savedDraft = null; bridge.close(); needsRefresh = false;
            const audit = await request();
            recordSkippedAudit(audit);
            if (!audit.required) { notice.hidden = true; discardNotice.hidden = true; window.AIRPG_PAGE_FEEDBACK.notify('Saved item review discarded. No legacy item conflicts remain.'); return; }
            const result = await request('/draft', { method: 'POST', body: {} });
            acceptDraft(result.draft); initialPage(); statusMessage = 'A new review was created from the current source.'; statusType = '';
            notice.hidden = false; discardNotice.hidden = false; presentDraft();
        }, 'Discarding the staged review and auditing the current items…');
    }
    async function inspect() {
        if (!enabled() || window.__AIRPG_GAME_LOADED__ !== true || busy || reviewOpen() || dirtyCount()) return;
        const serial = ++requestSerial;
        try {
            const result = await request();
            if (serial !== requestSerial || busy || reviewOpen() || dirtyCount()) return;
            recordSkippedAudit(result);
            notice.hidden = !result.required; discardNotice.hidden = !result.draft;
            if (result.required) { draft = result.draft; savedDraft = null; await open(); }
        } catch (error) { if (serial === requestSerial) window.AIRPG_PAGE_FEEDBACK.showError(error); }
    }
    window.AIRPG_ITEM_FAMILY_MIGRATION = {
        initialize(adapter) {
            bridge = adapter;
            if (!enabled()) return;
            notice = node('button', 'button button-secondary thing-family-migration-resume', 'Resume Item Family Review');
            notice.type = 'button'; notice.hidden = true; notice.addEventListener('click', open);
            document.querySelector('#itemCatalogueRefresh')?.after(notice);
            if (!notice.isConnected) document.querySelector('#storyToolsItemCataloguePanel')?.prepend(notice);
            discardNotice = node('button', 'button button-secondary thing-family-migration-resume', 'Discard Review / Start New');
            discardNotice.type = 'button'; discardNotice.hidden = true; discardNotice.addEventListener('click', discardAndRestart); notice.after(discardNotice);
            bridge.modal.querySelector('#thingStackCombinerDiscardBtn').addEventListener('click', discardAndRestart);
            bridge.modal.querySelector('#thingStackCombinerBackBtn').addEventListener('click', event => {
                if (!bridge.state()?.migration) return; event.stopImmediatePropagation(); back();
            }, true);
            bridge.modal.querySelector('#thingStackCombinerCancelBtn').addEventListener('click', event => {
                if (!bridge.state()?.migration) return; event.stopImmediatePropagation(); saveAndClose();
            }, true);
            window.addEventListener('beforeunload', event => { if (dirtyCount()) { event.preventDefault(); event.returnValue = ''; } });
            window.addEventListener('airpg:game-state-changed', event => {
                if (event.detail?.gameLoaded === false) { notifiedSkipSets.clear(); auditSkippedItems = []; }
                requestSerial += 1;
                if (dirtyCount()) { needsRefresh = true; statusMessage = 'Game state changed. Your local choices are preserved.'; notice.hidden = false; render(); return; }
                draft = null; savedDraft = null; needsRefresh = false; statusMessage = '';
                if (bridge.state()?.migration) bridge.close(); notice.hidden = true; discardNotice.hidden = true; inspect();
            });
            window.addEventListener('pagehide', event => { if (!event.persisted) requestSerial += 1; });
            queueMicrotask(inspect);
        },
        choose, next, renderExtras, decorateCard, open,
        closed() {
            bridge.modal.classList.remove('thing-stack-combiner-modal--migration');
            const actions = bridge.modal.querySelector('.thing-stack-combiner-modal__actions');
            actions.classList.remove('modal__footer');
            bridge.modal.querySelector('.thing-stack-combiner-modal__body').append(actions);
            bridge.modal.querySelector('#thingStackCombinerCards').classList.remove('thing-family-migration__groups');
            bridge.modal.querySelector('#thingStackCombinerBackBtn').hidden = false;
            bridge.modal.querySelector('#thingStackCombinerDiscardBtn').hidden = true;
            if (notice && draft) { notice.hidden = false; discardNotice.hidden = false; }
        },
        active: () => Boolean(bridge?.state()?.migration)
    };
})();
