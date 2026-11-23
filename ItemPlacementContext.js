'use strict';

/* A synchronous native placement notification boundary. The three complete
 * holder methods use this around their existing placement logic. It observes
 * final canonical state, including partial source loss on a thrown commit. */
const IdGenerator = require('./IdGenerator.js');

let active = null;
let pending = null;

function globals() { return require('./Globals.js'); }
function thing(id) { return require('./Thing.js').getById(id); }
function itemScope(id) {
  const resolver = globals().resolveContextEntityScope;
  if (typeof resolver !== 'function') throw new Error('Native Thing scope resolver is unavailable for item placement.');
  const scope = resolver('thing', id);
  if (scope?.kind === 'holder' && typeof scope.holderId === 'string' && scope.holderId.trim()) return scope;
  if (scope?.kind === 'unprojected') return scope;
  throw new Error(`Native Thing ${id} has no validated holder or unprojected scope.`);
}
function itemChange(id) {
  const current = thing(id);
  const scope = current ? itemScope(id) : null;
  return current ? { type: 'entity', projection: 'item', id,
    set: [...(scope.kind === 'holder' ? [{ path: 'holderId', value: scope.holderId }] : []),
      { path: 'quantity', value: current.count }], remove: [] }
    : { type: 'remove', projection: 'item', id };
}
function inputFor(record, changes) {
  return { runtimeGeneration: record.runtimeGeneration, operationId: record.operationId,
    operationVersion: record.operationVersion, changes };
}
function committedNotificationError(record, cause) {
  const error = new Error(`Item placement ${record.operationId} committed, but its context notification failed: ${cause.message}`, { cause });
  error.committedOperationId = record.operationId;
  error.committedOperationVersion = record.operationVersion;
  return error;
}
function retryPending() {
  if (!pending) return false;
  const { record, capture } = pending;
  try {
    if (!pending.input) pending.input = inputFor(record, finalChanges(record));
    globals().queueContextUpdate(pending.input);
    globals().releaseContextBeforeChange(capture);
    globals().getTurnPromptContext()?.releaseOperationReceipts([record.operationId]);
    pending = null;
  } catch (cause) { throw committedNotificationError(record, cause); }
  return true;
}
function captureItem(record, id) {
  if (record.captured.has(id)) return;
  const scope = thing(id) ? itemScope(id) : null;
  const capture = globals().captureContextBeforeChange(inputFor(record, [itemChange(id)]));
  record.captured.set(id, capture);
  record.beforeScopes.set(id, scope);
}
function finalChanges(record) {
  const Globals = globals();
  const changes = [];
  for (const id of new Set([...record.sourceIds, ...record.keeperIds])) {
    const final = itemChange(id);
    if (final.type === 'remove' && record.retiredUnpublishedSourceIds.has(id)) continue;
    const recipient = final.type === 'entity'
      ? final.set.find(entry => entry.path === 'holderId')?.value : null;
    const prior = record.beforeScopes.get(id);
    if (recipient && Globals.isContextEntityPending?.('npc', recipient)
      && prior?.kind === 'holder' && prior.holderId !== recipient) {
      changes.push({ type: 'remove', projection: 'item', id });
    }
    changes.push(final);
  }
  return changes;
}
function runPlacement(source, candidates, mutate, { mergeStacks = true, affectedSources = [] } = {}) {
  if (typeof mutate !== 'function') throw new TypeError('Item placement needs its complete native mutation callback.');
  const Globals = globals();
  if (!Globals.contextPublicationReady || !source?.id || thing(source.id) !== source) return mutate();
  if (!Array.isArray(candidates)) throw new TypeError('Native placement merge candidates must be a list.');
  if (!Array.isArray(affectedSources) || affectedSources.some(item => !item?.id)) {
    throw new TypeError('Native placement affected sources must be resolved Things with canonical IDs.');
  }
  const sources = [...new Map([source, ...affectedSources].map(item => [item.id, item])).values()];
  if (active) {
    for (const item of sources) {
      captureItem(active, item.id);
      active.sourceIds.add(item.id);
    }
    if (mergeStacks) {
      const keeper = require('./Thing.js').findMergeTarget(source, candidates);
      if (keeper) { captureItem(active, keeper.id); active.keeperIds.add(keeper.id); }
    }
    return mutate();
  }
  retryPending();
  const owner = Globals.getTurnPromptContext();
  if (!owner) throw new Error('Native item placement needs an installed context runtime.');
  const record = { runtimeGeneration: owner.runtimeGeneration,
    operationId: IdGenerator.nextSequential('context_item_placement'), operationVersion: '1',
    sourceIds: new Set(sources.map(item => item.id)), keeperIds: new Set(), captured: new Map(), beforeScopes: new Map(),
    retiredUnpublishedSourceIds: new Set() };
  try {
    for (const item of sources) captureItem(record, item.id);
    if (mergeStacks) {
      const keeper = require('./Thing.js').findMergeTarget(source, candidates);
      if (keeper) { captureItem(record, keeper.id); record.keeperIds.add(keeper.id); }
    }
  } catch (error) {
    for (const capture of record.captured.values()) Globals.releaseContextBeforeChange(capture);
    throw error;
  }
  let result;
  let mutationError;
  const previous = active;
  active = record;
  try {
    result = mutate();
    if (result && typeof result.then === 'function') {
      throw new TypeError('Native item placement callback must be synchronous.');
    }
  }
  catch (error) { mutationError = error; }
  finally { active = previous; }
  // A merge/delete retires an exact captured source, not merely its former
  // holder projection. The keeper still publishes its ordinary final quantity.
  // This also reconciles a committed deletion when later placement work threw.
  try {
    for (const id of record.sourceIds) {
      if (!thing(id) && typeof Globals.retireContextGeneratedThing === 'function'
        && Globals.retireContextGeneratedThing(id) === true) record.retiredUnpublishedSourceIds.add(id);
    }
  } catch (error) {
    mutationError = mutationError
      ? new AggregateError([mutationError, error], 'Item placement and generated Thing retirement both failed.', { cause: mutationError })
      : error;
  }
  const sourceCapture = record.captured.get(source.id);
  pending = { record, input: null, capture: sourceCapture };
  try { retryPending(); }
  catch (notificationError) {
    if (mutationError) {
      const error = new AggregateError([mutationError, notificationError],
        'Item placement changed native state and failed during context publication.', { cause: mutationError });
      error.committedOperationId = record.operationId;
      error.committedOperationVersion = record.operationVersion;
      throw error;
    }
    throw notificationError;
  }
  if (mutationError) throw mutationError;
  return result;
}
function runAffectedItems(sources, mutate) {
  if (!Array.isArray(sources)) throw new TypeError('Native affected item list must be an array.');
  if (typeof mutate !== 'function') throw new TypeError('Native affected item boundary needs a callback.');
  const unique = [...new Map(sources.filter(item => item?.id && thing(item.id) === item)
    .map(item => [item.id, item])).values()];
  if (!unique.length) return mutate();
  return runPlacement(unique[0], [], mutate, { mergeStacks: false, affectedSources: unique.slice(1) });
}
function beforeMerge(source, keeper, candidates) {
  if (!source?.id || !keeper?.id) return;
  if (active) {
    if (!Array.isArray(candidates) || !candidates.includes(keeper)) {
      throw new Error('Native stack keeper is not in the supplied holder candidates.');
    }
    captureItem(active, keeper.id);
    active.keeperIds.add(keeper.id);
  }
}
function runStandaloneMerge(source, keeper, candidates, mutate) {
  if (active || !globals().contextPublicationReady) {
    beforeMerge(source, keeper, candidates);
    return mutate();
  }
  return runPlacement(source, candidates, mutate);
}
function resetRuntime() {
  if (active) throw new Error('Cannot reset item placement context during a native placement.');
  pending = null;
}

module.exports = Object.freeze({ runPlacement, runAffectedItems, runStandaloneMerge, retryPending, resetRuntime });
