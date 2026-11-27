'use strict';
(() => {
    class PageFeedbackController {
        constructor() {
            this.jobs = new Map(); this.jobScopes = new Map(); this.entries = []; this.dialogs = new Set(); this.socket = null; this.closed = false;
            this.noticeHost = null; this.noticeRoot = null; this.presentationDisposed = false;
            const dispose = event => {
                if (event.persisted) return;
                window.removeEventListener('pagehide', dispose);
                this.presentationDisposed = true;
                this.noticeHost?.destroy(); this.noticeRoot?.remove();
                this.noticeHost = this.noticeRoot = null;
                window.AIRPG_WIDGETS.StatusSurface.destroyWithin(document.body);
                window.AIRPG_WIDGETS.BusyButton.destroyWithin(document.body);
            };
            window.addEventListener('pagehide', dispose);
        }
        notify(message, kind = 'info', options = {}) {
            if (this.presentationDisposed) throw new Error('Page feedback presentation has been disposed.');
            if (kind === 'error') {
                if (typeof message !== 'string' && (!message || typeof message.message !== 'string')) throw new TypeError('Error notifications require an original Error or a meaningful message.');
                return this.showError(typeof message === 'string' ? new Error(message) : message);
            }
            if (!this.noticeHost) {
                this.noticeRoot = document.createElement('div');
                this.noticeRoot.className = 'notice-host page-feedback-notices';
                this.noticeRoot.setAttribute('aria-live', 'polite');
                document.body.append(this.noticeRoot);
                this.noticeHost = new window.AIRPG_WIDGETS.NoticeHost(this.noticeRoot);
            }
            return this.noticeHost.show(message, { ...options, kind });
        }
        dialog(title, text, { returnFocus = document.activeElement, content = null } = {}) {
            if (content !== null && !(content instanceof Node)) throw new TypeError('Dialog content must be a DOM node.');
            const previous = returnFocus;
            const dialog = document.createElement('dialog'); dialog.className = 'page-feedback-dialog';
            dialog.setAttribute('aria-label', title);
            const heading = document.createElement('h2'); heading.textContent = title;
            const body = document.createElement('pre'); body.textContent = text;
            const close = document.createElement('button'); close.className = 'btn'; close.type = 'button'; close.textContent = 'Close';
            close.addEventListener('click', () => lifecycle.close());
            if (content !== null) {
                dialog.classList.add('page-feedback-dialog--content', 'modal__dialog');
                const header = document.createElement('header'); header.className = 'modal__header';
                const dismiss = document.createElement('button'); dismiss.className = 'modal__close'; dismiss.type = 'button'; dismiss.textContent = '×'; dismiss.setAttribute('aria-label', 'Close');
                dismiss.addEventListener('click', () => lifecycle.close());
                header.append(heading, dismiss);
                const container = document.createElement('div'); container.className = 'modal__body'; container.append(content);
                const footer = document.createElement('footer'); footer.className = 'modal__footer';
                close.className = 'btn btn-secondary'; footer.append(close);
                dialog.append(header, container, footer);
            } else dialog.append(heading, body, close);
            document.body.append(dialog); this.dialogs.add(dialog);
            const lifecycle = new window.AIRPG_WIDGETS.NativeDialog(dialog, {
                returnFocus: previous, removeOnClose: true,
                onClose: () => this.dialogs.delete(dialog)
            });
            lifecycle.open({ initialFocus: close }); return dialog;
        }
        showError(error, options) {
            if (error?.promptFailure) return window.AIRPG_PROMPT_WINDOWS.showFailure(error.promptFailure);
            const description = error?.error || error?.message;
            let message = typeof error === 'string' ? error : error?.stack || description || String(error);
            if (typeof error?.stack === 'string' && typeof description === 'string' && description && !error.stack.includes(description)) {
                message = `${description}\n\n${error.stack}`;
            }
            return this.dialog('Operation stopped', message, options);
        }
        showModelThinkTagWarning() {
            return this.dialog('Model reasoning tag filtered', 'The model returned a </think> tag. This may mean reasoning is enabled, or it may be a mistake by the model. Further </think> tags will be filtered out this session.');
        }
        formatTinyBrainStep(entry, { includeFamily = false } = {}) {
            const step = entry?.tinyBrainStep;
            if (!step) return '';
            const stage = step.checkpoint === null ? 'final response' : `checkpoint ${step.checkpoint}`;
            const description = `${stage} (attempt ${step.attempt})`;
            if (!includeFamily) return description[0].toUpperCase() + description.slice(1);
            const family = step.label.replace(/_tinybrain$/i, '').replace(/[_-]+/g, ' ');
            return `TinyBrain ${description} · ${family.charAt(0).toUpperCase()}${family.slice(1)}`;
        }
        async promptAction(id, action, clientId = null) {
            if (typeof id !== 'string' || !id || !['cancel','retry'].includes(action)) throw new Error('Invalid prompt action.');
            const response = await fetch(`/api/prompts/${encodeURIComponent(id)}/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(clientId ? { clientId } : {}) });
            const result = await response.json();
            if (!response.ok || !result.success) { const error = new Error(result.error || `Prompt action failed: HTTP ${response.status}`); error.stack = result.stack || error.stack; error.code = result.code; if (result.promptFailure) error.promptFailure = result.promptFailure; throw error; }
            return result;
        }
        validateJobScope(scope) {
            if (typeof scope !== 'string' || !scope.trim()) throw new Error('Job owner scope must be a nonempty name.');
        }
        validateJob(job) {
            if (typeof job?.id !== 'string' || !job.id) throw new Error('Job identity missing.');
            if (typeof job.status !== 'string' || !job.status) throw new Error('Job status missing.');
            if (job.promptIds !== undefined && (!Array.isArray(job.promptIds) || job.promptIds.some(id => typeof id !== 'string' || !id))) throw new Error('Job prompt identities must be an array of nonempty strings.');
        }
        setJobs(scope, jobs) {
            this.validateJobScope(scope);
            if (!Array.isArray(jobs)) throw new Error('Job scope snapshot must be an array.');
            const snapshot = new Map();
            const seen = new Set();
            for (const job of jobs) {
                this.validateJob(job);
                if (seen.has(job.id)) throw new Error(`Duplicate job identity in scope "${scope}".`);
                seen.add(job.id);
                if (['queued', 'running', 'pause-requested'].includes(job.status)) snapshot.set(job.id, { ...job, ownerScope: scope });
            }
            if (snapshot.size) this.jobScopes.set(scope, snapshot);
            else this.jobScopes.delete(scope);
            this.renderJobScopes();
        }
        trackJob(job, scope = job?.ownerScope ?? 'default') {
            this.validateJobScope(scope);
            this.validateJob(job);
            const snapshot = new Map(this.jobScopes.get(scope));
            if (['queued', 'running', 'pause-requested'].includes(job.status)) snapshot.set(job.id, { ...job, ownerScope: scope });
            else snapshot.delete(job.id);
            if (snapshot.size) this.jobScopes.set(scope, snapshot);
            else this.jobScopes.delete(scope);
            this.renderJobScopes();
        }
        renderJobScopes() {
            this.jobs.clear();
            for (const snapshot of this.jobScopes.values()) for (const job of snapshot.values()) {
                const previous = this.jobs.get(job.id);
                this.jobs.set(job.id, previous ? { ...job, promptIds: [...new Set([...(previous.promptIds || []), ...(job.promptIds || [])])] } : job);
            }
            this.render();
        }
        ownedPromptIds() { return new Set([...this.jobs.values()].flatMap(job => job.promptIds || [])); }
        groupFailure(payload) {
            const owned = this.ownedPromptIds();
            const matches = this.entries.filter(entry => owned.has(entry.id) && entry.progressGroupId === payload.progressGroupId);
            if (!owned.has(payload.promptId) && !matches.length) return;
            if (!Array.isArray(payload.failedResponses)) throw new Error('Invalid owned prompt failure response.');
            this.entries = this.entries.map(entry => matches.includes(entry) ? { ...entry, failedResponses: payload.failedResponses, responseFailed: !payload.promptId || entry.id === payload.promptId } : entry);
            this.render();
        }
        mount() { if (document.getElementById('chatForm') || document.querySelector('script[src="/js/chat.js"]')) return; this.dock = document.createElement('aside'); this.dock.className = 'page-feedback-progress prompt-progress-dock'; this.dock.setAttribute('aria-live','polite'); this.dock.setAttribute('aria-label','AI prompt activity'); document.body.append(this.dock); this.render(); this.connect(); window.addEventListener('pagehide', () => { this.closed = true; this.socket?.close(); }); }
        connect() {
            if (this.closed) return;
            const id = `feedback-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            this.socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?clientId=${encodeURIComponent(id)}`);
            this.socket.addEventListener('message', event => {
                try {
                    const payload = JSON.parse(event.data);
                    switch (payload.type) {
                        case 'prompt_progress':
                            this.entries = payload.entries || [];
                            this.render();
                            break;
                        case 'prompt_progress_cleared':
                            this.entries = [];
                            this.render();
                            break;
                        case 'prompt_progress_group_failure':
                            this.groupFailure(payload);
                            break;
                        case 'prompt_failed':
                            window.AIRPG_PROMPT_WINDOWS.showFailure(payload);
                            break;
                        case 'model_think_tag_filtered':
                            this.showModelThinkTagWarning();
                            break;
                    }
                } catch (error) {
                    this.showError(error);
                }
            });
            this.socket.addEventListener('close', () => {
                this.entries = [];
                if (!this.presentationDisposed) this.render();
                if (!this.closed) setTimeout(() => this.connect(), 2000);
            });
        }
        render() {
            if (!this.dock) return;
            if (!this.progressRows) {
                this.progressRows = new window.AIRPG_WIDGETS.SnapshotList(this.dock, {
                    create: record => {
                        if (record.kind === 'job') return document.createElement('p');
                        const row = document.createElement('div');
                        row.className = 'page-feedback-progress__row';
                        row.feedbackLabel = document.createElement('span');
                        row.append(row.feedbackLabel);
                        const actions = new window.AIRPG_WIDGETS.ActionGroup(row, {
                            onAction: async (action, { button }) => {
                                const entry = row.feedbackEntry;
                                if (action === 'view') {
                                    this.dialog(entry.label || 'Prompt', `${entry.promptText || ''}\n\n${entry.previewText || ''}${entry.failedResponses?.length ? `\n\nEarlier invalid responses:\n${entry.failedResponses.join('\n\n')}` : ''}`);
                                    return;
                                }
                                actions.setPending(['cancel', 'retry'], true);
                                try {
                                    await this.promptAction(entry.id, action);
                                    if (action === 'retry') this.notify(`Retry requested for ${entry.label || 'prompt'}.`);
                                }
                                catch (error) { this.showError(error, { returnFocus: button.isConnected ? button : document.activeElement }); }
                                finally { if (!actions.destroyed) actions.setPending(['cancel', 'retry'], false); }
                            }
                        });
                        return row;
                    },
                    update: (row, record) => {
                        if (record.kind === 'job') { row.textContent = record.text; return; }
                        const entry = record.entry;
                        row.feedbackEntry = entry;
                        const receivedCount = entry.receivedCount ?? entry.bytes;
                        const hasResponse = Number.isFinite(receivedCount) && receivedCount > 0;
                        const hasContextProgress = Number.isFinite(entry.contextProgressFraction) && entry.contextProgressFraction > 0;
                        const importing = entry.progressPhase === 'context' && entry.isComplete !== true && entry.isGroupWaiting !== true && (!hasResponse || hasContextProgress);
                        const contextPercent = Number.isFinite(entry.contextProgressFraction) ? ` · ${Math.floor(entry.contextProgressFraction * 100)}%` : '';
                        const step = this.formatTinyBrainStep(entry);
                        const progress = entry.isRetrying ? 'Retrying…'
                            : importing ? `Importing context${contextPercent}` : `${receivedCount ?? 0} characters`;
                        const retry = entry.retries > 0 && !entry.isRetrying ? `Retry ${entry.retries}` : '';
                        const label = [entry.label || 'Prompt', step, progress, retry].filter(Boolean).join(' · ');
                        if (row.feedbackLabel.textContent !== label) row.feedbackLabel.textContent = label;
                        window.AIRPG_WIDGETS.ActionGroup.get(row).update(['view', 'cancel', 'retry'].map(id => ({
                            id, className: 'btn', label: id[0].toUpperCase() + id.slice(1),
                            disabled: id !== 'view' && (entry.isComplete || entry.isGroupWaiting || entry.isRetrying)
                        })));
                    },
                    dispose: row => window.AIRPG_WIDGETS.ActionGroup.destroyWithin(row)
                });
                const dispose = event => {
                    if (event.persisted) return;
                    window.removeEventListener('pagehide', dispose);
                    this.progressRows.destroy();
                };
                window.addEventListener('pagehide', dispose);
            }
            const owned = this.ownedPromptIds();
            const entries = this.entries.filter(entry => owned.has(entry.id));
            this.progressRows.render([
                ...[...this.jobs.values()].map(job => ({ id: `job:${job.id}`, kind: 'job', text: `${job.label || job.kind || 'Outline work'} · ${job.status === 'pause-requested' ? 'Pausing after this step' : job.status}` })),
                ...entries.map(entry => ({ id: `prompt:${entry.id}`, kind: 'prompt', entry }))
            ]);
            this.dock.hidden = !this.jobs.size && !entries.length;
        }

    }
    window.PageFeedbackController = PageFeedbackController;
    window.AIRPG_PAGE_FEEDBACK = new PageFeedbackController();
    document.addEventListener('DOMContentLoaded',()=>window.AIRPG_PAGE_FEEDBACK.mount());
})();
