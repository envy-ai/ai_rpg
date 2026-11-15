(function () {
  let pendingLoadInProgress = false;
  let loadWarningReceipt = null;
  let displayedLoadWarningsId = null;
  const loadWarningSeenKey = 'airpg:last-load-warning-id';

  async function getPendingLoadIntent() {
    const response = await fetch('/api/pending-load', { cache: 'no-store' });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.success) {
      loadWarningReceipt = null;
      return null;
    }
    loadWarningReceipt = { id: data.loadWarningsId, warnings: data.loadWarnings };
    return data.pendingLoad || null;
  }

  function showLoadWarnings() {
    const { id, warnings } = loadWarningReceipt || {};
    if (warnings === undefined || (Array.isArray(warnings) && warnings.length === 0)) return;
    if (!Array.isArray(warnings)) throw new Error('loadWarnings: expected the successful load warning list. Reload the page after correcting the load response.');
    if (typeof id !== 'string' || !id) throw new Error('loadWarningsId: the successful load warning receipt is missing its identity. Restore its receipt ID before displaying warnings.');
    if (displayedLoadWarningsId === id || window.sessionStorage.getItem(loadWarningSeenKey) === id) return;
    const messages = warnings.map((warning, index) => {
      if (typeof warning?.message !== 'string' || !warning.message.trim()) throw new Error(`loadWarnings[${index}].message: a warning message is required.`);
      return `${index + 1}. ${warning.message}`;
    });
    window.AIRPG_PAGE_FEEDBACK.dialog('Save loaded with warnings',
      `The save loaded successfully. Review these warnings; you can continue playing.\n\n${messages.join('\n\n')}`);
    displayedLoadWarningsId = id;
    window.sessionStorage.setItem(loadWarningSeenKey, id);
  }

  async function clearPendingLoadIntent() {
    await fetch('/api/pending-load', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' }
    }).catch(() => {});
  }

  async function loadPendingGame(intent) {
    if (pendingLoadInProgress || !intent?.saveName) {
      return;
    }
    pendingLoadInProgress = true;
    const clientId = window.AIRPG_CLIENT_ID
      || (window.localStorage ? window.localStorage.getItem('airpg:clientId') : null);
    try {
      const response = await fetch('/api/load', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saveName: intent.saveName,
          saveType: intent.saveType === 'autosaves' ? 'autosaves' : 'saves',
          clientId,
          fromPendingLoad: true
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.success) {
        throw new Error(data?.error || `HTTP ${response.status}`);
      }
      await clearPendingLoadIntent();
      window.location.href = '/#tab-adventure';
      window.location.reload();
    } catch (error) {
      pendingLoadInProgress = false;
      window.alert(`Pending save load failed: ${error.message || error}`);
    }
  }

  async function checkPendingLoad() {
    const intent = await getPendingLoadIntent();
    if (!intent) {
      showLoadWarnings();
      return;
    }
    if (window.location.pathname !== '/') {
      window.location.href = '/?pendingLoad=1#tab-adventure';
      return;
    }
    await loadPendingGame(intent);
  }

  window.AIRPG_PENDING_LOAD = {
    check: checkPendingLoad,
    get: getPendingLoadIntent,
    load: loadPendingGame
  };

  window.addEventListener('DOMContentLoaded', () => {
    checkPendingLoad().catch(error => {
      console.warn('Failed to check pending load intent:', error);
      window.AIRPG_PAGE_FEEDBACK.showError(error);
    });
  });
})();
