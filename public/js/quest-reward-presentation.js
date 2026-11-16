(() => {
    'use strict';
    const capabilityLabels = Object.freeze({ isCraftingStation: 'Crafting station',
        isProcessor: 'Processor', isProcessingStation: 'Processing station', isHarvestable: 'Harvest point', isContainer: 'Container',
        isVehicle: 'Vehicle', isSalvageable: 'Salvageable', requiresCheckToOpen: 'Locked container' });
    const describeCapability = key => capabilityLabels[key] || key.replace(/^is/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    const node = (tag, className, text) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined && text !== null) element.textContent = text;
        return element;
    };
    async function request(url, options = {}) {
        const response = await fetch(url, { cache: 'no-store', ...options });
        const data = await response.json();
        if (!response.ok || data.success === false) {
            const error = new Error(data.error || `Request failed: HTTP ${response.status}`);
            if (data.stack) error.stack = data.stack;
            Object.assign(error, { code: data.code, delivery: data.delivery, choices: data.choices });
            throw error;
        }
        return data;
    }
    function describeBenefit(entry, result = null) {
        if (result?.display?.summary) return result.display.summary;
        const label = entry.label || entry.techniqueName || entry.favorName || entry.targetId || entry.type;
        if (entry.type === 'technique-learn' || entry.type === 'technique-upgrade') {
            return `${entry.type === 'technique-learn' ? 'Learn' : 'Upgrade'}: ${label}${entry.disciplineName ? ` · ${entry.disciplineName}` : ''}${entry.promisedChange ? ` — ${entry.promisedChange}` : ''} · Discipline access included${entry.blocker ? ` · ${entry.blocker}` : ''}`;
        }
        if (entry.type === 'faction-favor' || entry.type === 'individual-favor') {
            return `${entry.type === 'faction-favor' ? 'Faction favor' : 'Individual favor'}: ${label}${entry.providerName || entry.factionName ? ` — ${entry.providerName || entry.factionName}` : ''} · Repeatable access${entry.cooldownMinutes ? ` · ${entry.cooldownMinutes} minute cooldown` : ''}${entry.requirementText ? ` · ${entry.requirementText}` : ''}`;
        }
        if (entry.type === 'property') return `${entry.subtype === 'region' ? 'Region' : 'Location'} ownership: ${label}${entry.recipientName || entry.recipientCharacterId ? ` → ${entry.recipientName || entry.recipientCharacterId}` : ''}`;
        if (entry.type === 'knowledge' && entry.subtype === 'route') return `Route knowledge: ${entry.sourceLocationName || entry.sourceLocationId} → ${entry.destinationLocationName || entry.destinationLocationId}`;
        if (entry.type === 'party-member') return `Party member: ${label}${entry.role ? ` (${entry.role})` : ''}`;
        return `${label}${entry.description ? ` — ${entry.description}` : ''}`;
    }
    function isCommitted(quest, reward) {
        return Boolean(reward.id && (quest.appliedRewardBenefitIds?.includes(reward.id)
            || quest.rewardBenefitResults?.[reward.id] || reward.committed || reward.identityLocked
            || quest.committedRewardBenefitIds?.includes(reward.id)));
    }

    class LargeItemChoices {
        constructor(chat) {
            this.chat = chat;
            this.pending = new Map();
            this.drafts = new Map();
            this.inFlight = new Set();
        }
        update(history) {
            const next = new Map();
            for (const entry of history) {
                if (entry?.type !== 'quest-large-item-delivery') continue;
                const delivery = entry.metadata?.delivery || entry.delivery;
                if (delivery?.status === 'pending') next.set(delivery.id, delivery);
                else if (delivery?.id) this.drafts.delete(delivery.id);
            }
            this.pending = next;
        }
        async sync() {
            const data = await request('/api/quests/large-item-deliveries');
            if (!Array.isArray(data.deliveries)) throw new Error('large-item-deliveries.deliveries must be a list.');
            this.pending = new Map(data.deliveries.filter(d => d.status === 'pending').map(d => [d.id, d]));
            return data;
        }
        review() {
            const id = this.pending.keys().next().value;
            if (!id) return;
            window.activateTab?.('adventure');
            const card = this.chat.chatLog?.querySelector(`[data-delivery-id="${CSS.escape(id)}"]`);
            if (!card) {
                this.chat.refreshChatHistory({ throwOnError: true }).then(() => {
                    const current = this.chat.chatLog?.querySelector(`[data-delivery-id="${CSS.escape(id)}"]`);
                    if (!current) throw new Error(`Pending delivery ${id} is missing its canonical chat choice. Refresh history or retry when the creating turn has settled.`);
                    this.review();
                }).catch(error => this.chat.showChatErrorPopup(error));
                return;
            }
            card.classList.remove('chat-bubble-hidden-by-filter');
            card.removeAttribute('aria-hidden');
            const details = card.querySelector('details');
            if (details) details.open = true;
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            card.querySelector('select, button')?.focus();
        }
        render(entry) {
            const delivery = entry.metadata?.delivery || entry.delivery;
            if (!delivery?.id) throw new Error('A large item delivery row is missing metadata.delivery.id.');
            const root = node('div', `message quest-large-item-delivery quest-large-item-delivery--${delivery.status}`);
            root.dataset.deliveryId = delivery.id;
            root.dataset.entryId = entry.id || '';
            root.dataset.timestamp = entry.timestamp || '';
            const signal = this.chat.messageControlSignal(root);
            const { details, summary } = window.AIRPG_WIDGETS.createDisclosure({ document, className: 'quest-offer', summaryClass: 'quest-offer__summary', open: delivery.status === 'pending' });
            const reward = delivery.reward || delivery.result?.display || {};
            summary.append(node('span', 'quest-offer__icon', '📦'), node('span', 'quest-offer__title', reward.name || 'Large item reward'), node('span', 'quest-offer__badge', delivery.status === 'pending' ? 'Choose delivery location' : delivery.status));
            const body = node('div', 'quest-offer__body');
            body.append(node('p', 'quest-offer__description', reward.description || ''));
            const facts = [reward.rarity, reward.level !== undefined ? `Level ${reward.level}` : '', ...(reward.capabilities || []).map(describeCapability)].filter(Boolean);
            body.append(node('p', 'help-text', facts.join(' · ')));
            if (delivery.status !== 'pending') {
                body.append(node('p', 'quest-offer__decision-status', delivery.result?.display?.summary || delivery.result?.summary || (delivery.status === 'declined' ? 'This large item reward was declined.' : `Delivered to ${delivery.result?.display?.locationName || delivery.result?.locationId || 'the selected location'}.`)));
            } else {
                const previous = this.drafts.get(delivery.id);
                const draft = previous?.runtimeGeneration === delivery.runtimeGeneration && previous?.revision === delivery.revision ? previous : { runtimeGeneration: delivery.runtimeGeneration, revision: delivery.revision, regionId: '', locationId: '', optionsToken: null };
                this.drafts.set(delivery.id, draft);
                const searchableField = (labelText, emptyLabel) => {
                    const field = window.AIRPG_WIDGETS.createField({ label: labelText, type: 'select', className: 'form-group' });
                    const controlId = field.input.id;
                    const root = node('div'); root.dataset.label = labelText;
                    field.input.replaceWith(root);
                    const picker = new window.AIRPG_WIDGETS.SearchableSelect(root, { emptyLabel, disabled: true });
                    let choicesByLabel = new Map();
                    const syncLabel = () => { picker.choices.id = controlId; field.label.htmlFor = controlId; };
                    syncLabel();
                    signal.addEventListener('abort', () => picker.destroy(), { once: true });
                    return {
                        field: field.field, root, picker,
                        get value() { return choicesByLabel.get(picker.getValue())?.id || ''; },
                        setDisabled(disabled) { picker.setDisabled(disabled); },
                        setOptions(options, selectedId = '', placeholder = emptyLabel) {
                            const active = document.activeElement;
                            const focusPart = root.contains(active) ? active === picker.search ? 'search' : 'choices' : null;
                            choicesByLabel = new Map(options.map(option => [option.label || `${option.name} · ${option.id}${option.visited === false ? ' · Unvisited' : ''}${option.isVehicle ? ' · Vehicle' : ''}`, option]));
                            const selectedLabel = [...choicesByLabel].find(([, option]) => option.id === selectedId)?.[0] || '';
                            picker.emptyLabel = placeholder;
                            picker.setValue('');
                            if (picker.search) picker.search.value = '';
                            picker.setOptions([...choicesByLabel.keys()]);
                            picker.setValue(selectedLabel);
                            syncLabel();
                            if (focusPart && !picker.disabled) picker[focusPart]?.focus({ preventScroll: true });
                        }
                    };
                };
                const region = searchableField('Region', 'Choose a region…');
                const location = searchableField('Location', 'Choose a region first…');
                const status = node('p', 'help-text', 'Choose a destination to continue your adventure.');
                status.setAttribute('role', 'status');
                const actions = node('div', 'quest-offer__actions');
                const group = new window.AIRPG_WIDGETS.ActionGroup(actions, { onAction: async action => {
                    if (signal.aborted || this.inFlight.has(delivery.id)) return;
                    if (action === 'decline') return this.confirmDecline(delivery, actions.querySelector('[data-action-id="decline"]') || actions.querySelector('button'));
                    group.setPending(['deliver', 'decline'], true);
                    try { await this.decide(delivery, 'delivered', draft); }
                    catch (_) { /* decide presents the original persistent error. */ }
                    finally { if (!group.destroyed) { group.setPending(['deliver', 'decline'], false); updateActions(); } }
                }});
                const updateActions = () => group.update([
                    { id: 'deliver', label: 'Deliver large item', className: 'btn btn-primary', disabled: !draft.locationId || !draft.optionsToken || this.inFlight.has(delivery.id) },
                    { id: 'decline', label: 'Decline large item…', className: 'btn btn-secondary', disabled: this.inFlight.has(delivery.id) }
                ]);
                updateActions();
                let requestSequence = 0;
                const loadLocations = async (regionId, savedLocation = '') => {
                    const sequence = ++requestSequence;
                    location.setDisabled(true);
                    location.setOptions([], '', regionId ? 'Loading locations…' : 'Choose a region first…');
                    draft.locationId = ''; draft.optionsToken = null; updateActions();
                    if (!regionId) return;
                    try {
                        const data = await request(`/api/quests/large-item-deliveries/${encodeURIComponent(delivery.id)}/locations?regionId=${encodeURIComponent(regionId)}`);
                        if (signal.aborted || sequence !== requestSequence || draft.regionId !== regionId) return;
                        location.setOptions(data.locations, savedLocation, 'Choose a location…');
                        draft.locationId = location.value; draft.optionsToken = data.optionsToken;
                        location.setDisabled(false); updateActions();
                    } catch (error) { if (!signal.aborted && sequence === requestSequence) this.chat.showChatErrorPopup(error); }
                };
                region.root.addEventListener('change', () => { draft.regionId = region.value; loadLocations(draft.regionId); }, { signal });
                location.root.addEventListener('change', () => { draft.locationId = location.value; updateActions(); }, { signal });
                body.append(region.field, location.field, status, actions);
                request(`/api/quests/large-item-deliveries/${encodeURIComponent(delivery.id)}/regions`).then(data => {
                    if (signal.aborted) return;
                    region.setOptions(data.regions, draft.regionId);
                    if (!region.value) { draft.regionId = ''; draft.locationId = ''; draft.optionsToken = null; }
                    region.setDisabled(false);
                    if (draft.regionId) loadLocations(draft.regionId, draft.locationId);
                }).catch(error => { if (!signal.aborted) this.chat.showChatErrorPopup(error); });
            }
            details.append(body); root.append(details);
            this.chat.decorateChatBubbleElement(root, entry, 'Large Item Deliveries');
            return root;
        }
        confirmDecline(delivery, returnFocus) {
            const dialog = node('dialog', 'page-feedback-dialog');
            dialog.setAttribute('aria-label', `Decline ${delivery.reward?.name || 'large item'}?`);
            const cancel = node('button', 'btn btn-secondary', 'Cancel'); cancel.type = 'button';
            const decline = node('button', 'btn btn-danger', 'Decline large item'); decline.type = 'button';
            dialog.append(node('h2', '', `Decline ${delivery.reward?.name || 'large item'}?`), node('p', '', 'This permanently gives up this reward. Cancel or Escape returns to the pending choice.'), cancel, decline);
            document.body.append(dialog);
            const lifecycle = new window.AIRPG_WIDGETS.NativeDialog(dialog, { returnFocus, removeOnClose: true });
            cancel.addEventListener('click', () => lifecycle.close());
            decline.addEventListener('click', async () => {
                lifecycle.setPending(true); cancel.disabled = true; decline.disabled = true;
                try { await this.decide(delivery, 'declined'); lifecycle.setPending(false); lifecycle.close(); }
                catch (error) { lifecycle.setPending(false); cancel.disabled = false; decline.disabled = false; }
            });
            lifecycle.open({ initialFocus: cancel });
        }
        async decide(delivery, decision, draft = {}) {
            this.inFlight.add(delivery.id);
            try {
                await request(`/api/quests/large-item-deliveries/${encodeURIComponent(delivery.id)}/decide`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision, revision: delivery.revision, runtimeGeneration: delivery.runtimeGeneration, clientId: this.chat.clientId, ...(decision === 'delivered' ? { regionId: draft.regionId, locationId: draft.locationId, optionsToken: draft.optionsToken } : {}) }) });
                this.pending.delete(delivery.id); this.drafts.delete(delivery.id);
                await this.chat.refreshChatHistory({ throwOnError: true });
                await this.chat.checkLocationUpdate({ throwOnError: true });
                if (document.querySelector('[data-tab=map]')?.classList.contains('active')) await window.loadRegionMap?.();
                if (document.querySelector('[data-tab=world-map]')?.classList.contains('active')) await window.loadWorldMap?.();
            } catch (error) {
                if (error.delivery?.status && error.delivery.status !== 'pending') { this.pending.delete(delivery.id); this.drafts.delete(delivery.id); }
                if (error.code?.includes('STALE') || (error.delivery && error.delivery.status !== 'pending')) {
                    this.drafts.delete(delivery.id);
                    await this.chat.refreshChatHistory({ throwOnError: true });
                }
                this.chat.showChatErrorPopup(error);
                throw error;
            } finally { this.inFlight.delete(delivery.id); }
        }
    }
    window.QuestRewardPresentation = { describeBenefit, describeCapability, isCommitted, request, LargeItemChoices };
})();
