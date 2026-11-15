'use strict';

/** Finish one player turn's quest check before its deferred maintenance prompts. */
async function runPostEventQuestAndMaintenance({
    eventResult,
    questChecks,
    runMaintenance,
    onSignaledQuestCheckError = null,
    shouldSkipMaintenanceOnError = () => false,
    shouldRunMaintenance = () => true
} = {}) {
    if (!questChecks || typeof questChecks.runQuestChecks !== 'function'
        || typeof questChecks.eventResultIndicatesAnyQuestObjectivesCompleted !== 'function'
        || typeof questChecks.resolveEventSignaledQuestCheck !== 'function') {
        throw new TypeError('Post-event quest phases require the native quest-check service.');
    }
    if (typeof runMaintenance !== 'function' || typeof shouldSkipMaintenanceOnError !== 'function'
        || typeof shouldRunMaintenance !== 'function'
        || (onSignaledQuestCheckError !== null && typeof onSignaledQuestCheckError !== 'function')) {
        throw new TypeError('Post-event quest phases require maintenance and error-policy callbacks.');
    }

    let questResult = null;
    let questError = null;
    try {
        questResult = await questChecks.runQuestChecks();
        if (questChecks.eventResultIndicatesAnyQuestObjectivesCompleted(eventResult)) {
            try {
                questResult = await questChecks.resolveEventSignaledQuestCheck({
                    eventResult, existingQuestResult: questResult
                });
            } catch (error) {
                if (shouldSkipMaintenanceOnError(error)) throw error;
                if (!onSignaledQuestCheckError) throw error;
                await onSignaledQuestCheckError(error);
            }
        }
    } catch (error) {
        questError = error;
    }

    let maintenanceError = null;
    if ((!questError || !shouldSkipMaintenanceOnError(questError)) && shouldRunMaintenance()) {
        try { await runMaintenance(); }
        catch (error) { maintenanceError = error; }
    }
    if (questError && maintenanceError) throw new AggregateError([questError, maintenanceError],
        'Quest checking and post-event maintenance both failed.', { cause: questError });
    if (questError) throw questError;
    if (maintenanceError) throw maintenanceError;
    return questResult;
}

module.exports = { runPostEventQuestAndMaintenance };
