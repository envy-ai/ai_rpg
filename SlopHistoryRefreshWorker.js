const { parentPort } = require('worker_threads');
const { prepareSlopHistorySnapshot } = require('./SlopAnalysisSnapshot.js');

if (!parentPort) {
    throw new Error('Slop history refresh worker requires a parent thread.');
}

parentPort.on('message', ({ id, key, payload }) => {
    try {
        parentPort.postMessage({ id, key, snapshot: prepareSlopHistorySnapshot(payload) });
    } catch (error) {
        parentPort.postMessage({
            id,
            key,
            error: { message: error.message, stack: error.stack }
        });
    }
});
