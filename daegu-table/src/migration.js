import data from './data.js';
import { artworkId, episodes, fresh, resetEnergyClock, issueOrders, items, phases } from './engine.js';

const badLegacy = () => { throw new Error('BAD_LEGACY_SAVE'); };
const safeNumber = n => Number.isSafeInteger(n) && n >= 0;
const isRecord = v => Boolean(v && typeof v === 'object' && !Array.isArray(v));

function validateIds(ids, allowed) {
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length || ids.some(id => !allowed.includes(id))) badLegacy();
  return ids.slice();
}

export function migrateLegacy(current, legacy, now) {
  if (current.migrationReceipt) {
    throw new Error(current.migrationReceipt.profileId === legacy?.profileId ? 'ALREADY_IMPORTED' : 'IMPORT_HAS_PROGRESS');
  }
  if (current.nextItem !== 1 || current.coins || current.completed.length || current.purchased.length !== 1) {
    throw new Error('IMPORT_HAS_PROGRESS');
  }
  if (!isRecord(legacy) || legacy.schemaVersion !== 7 || typeof legacy.profileId !== 'string' ||
      !safeNumber(legacy.revision) || !isRecord(legacy.settings) || !isRecord(legacy.episodes) ||
      !episodes.some(episode => episode.id === legacy.activeEpisodeId)) badLegacy();

  const state = fresh(now);
  state.profileId = current.profileId;
  state.revision = current.revision + 1;
  const prepared = new Map();
  const progress = new Set();
  function copyItem(item, belongs, seen) {
    if (!isRecord(item) || !safeNumber(item.instanceId) || item.instanceId < 1 || seen.has(item.instanceId)) badLegacy();
    const spec = items.get(item.itemId);
    if (!spec || !belongs(item.itemId) || !spec.movable) badLegacy();
    seen.add(item.instanceId);
    return { itemId: item.itemId, instanceId: state.nextItem++ };
  }

  for (const episode of episodes) {
    const id = episode.id;
    const slot = legacy.episodes[id];
    if (!isRecord(slot) || slot.schemaVersion !== 1 || slot.episodeId !== id ||
        !Array.isArray(slot.board) || slot.board.length !== 30 || !safeNumber(slot.coins)) badLegacy();
    const allowedOrders = data.orders.filter(order => order.episodeId === id).map(order => order.id);
    const belongs = key => typeof key === 'string' && episode.prefixes.some(prefix => key.startsWith(prefix));
    const allowedItems = [...items.keys()].filter(key => belongs(key) && items.get(key).discoverable);
    const completed = validateIds(slot.completedOrderIds, allowedOrders);
    const discovered = validateIds(slot.discoveredItemIds, allowedItems);
    const owned = validateIds(slot.unlockedArtworkIds, [artworkId(id)]);
    const seen = new Set();
    const fixed = new Set([...episode.toolIds, ...data.generators.filter(g => g.episodeId === id).map(g => g.id)]);
    const boardItems = [];
    for (const item of slot.board) {
      if (item === null) continue;
      if (fixed.has(item?.itemId)) {
        if (!safeNumber(item.instanceId) || item.instanceId < 1 || seen.has(item.instanceId)) badLegacy();
        seen.add(item.instanceId);
      } else boardItems.push(copyItem(item, belongs, seen));
    }
    prepared.set(id, boardItems);
    state.coins += slot.coins;
    if (!safeNumber(state.coins)) badLegacy();
    state.completed.push(...completed);
    state.counts[id] = completed.length;
    state.discovered.push(...discovered);
    state.owned.push(...owned);
    if (slot.tutorial?.status && slot.tutorial.status !== 'active') state.tutorial[id] = -1;
    let loaded = false;
    for (const toolId of episode.toolIds) {
      if (toolId === 'TL001') continue;
      const saved = slot.toolState?.[toolId];
      if (!isRecord(saved)) badLegacy();
      if (toolId === 'TL002') {
        if (!['EMPTY', 'LOADED'].includes(saved.status)) badLegacy();
        if (saved.status === 'LOADED') {
          // v7 keeps only this basket phase. The fixed recipe identifies the ingredient.
          state.basket = { itemId: 'GZ004', instanceId: state.nextItem++ };
          loaded = true;
        }
        continue;
      }
      const spec = phases.get(toolId);
      if (!spec.transitions.some(step => step.fromStatus === saved.status)) badLegacy();
      const stored = saved.inputs ?? [];
      if (!Array.isArray(stored) || stored.length > spec.capacity || (saved.status === 'EMPTY' && stored.length)) badLegacy();
      const inputs = stored.map(item => copyItem(item, belongs, seen));
      if (['TL003', 'TL004'].includes(toolId) && saved.status !== 'EMPTY' && !inputs.length) {
        // Earlier v7 single-ingredient tools record the phase without the original instance.
        inputs.push({ itemId: spec.acceptsItemId, instanceId: state.nextItem++ });
      }
      const lastUnload = spec.transitions.find(step => step.fromStatus === saved.status && step.action === 'UNLOAD_TOOL');
      if (lastUnload) {
        const last = inputs.at(-1)?.itemId;
        if (last !== lastUnload.outputId && !(toolId === 'TL008' && last === 'TG006')) badLegacy();
      }
      state.cooking[toolId] = { status: saved.status, inputs };
      loaded ||= saved.status !== 'EMPTY';
    }
    if (boardItems.length || completed.length || discovered.length || owned.length || slot.coins || loaded) progress.add(id);
  }

  const lastPlayed = legacy.activeEpisodeId;
  progress.add(lastPlayed);
  const highest = episodes.findLastIndex(({ id }) => progress.has(id));
  state.purchased = episodes.slice(0, highest + 1).map(entry => entry.id);
  const priority = [lastPlayed, ...episodes.map(entry => entry.id).filter(id => id !== lastPlayed)];
  const contents = priority.flatMap(id => prepared.get(id));
  state.board.splice(0, Math.min(contents.length, state.board.length), ...contents.slice(0, state.board.length));
  state.recovery = contents.slice(state.board.length);

  const energy = legacy.episodes[lastPlayed].energy;
  if (!isRecord(energy) || !safeNumber(energy.current) || energy.current > 100 ||
      !safeNumber(energy.lastObservedAtMs) ||
      (energy.current < 100 && (!safeNumber(energy.nextRechargeAtMs) || energy.nextRechargeAtMs <= energy.lastObservedAtMs))) badLegacy();
  state.energy = energy.current;
  state.lastObservedAt = energy.lastObservedAtMs;
  resetEnergyClock(state, now);
  for (const key of Object.keys(state.settings)) {
    if (typeof legacy.settings[key] !== 'boolean') badLegacy();
    state.settings[key] = legacy.settings[key];
  }
  state.migrationReceipt = { profileId: legacy.profileId, revision: legacy.revision, activeEpisodeId: lastPlayed };
  issueOrders(state);
  return state;
}

export function readLegacyKitchen() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) { resolve(null); return; }
    const request = indexedDB.open('daegu-table');
    let absent = false;
    request.onupgradeneeded = () => {
      absent = true;
      request.transaction.abort();
    };
    request.onerror = () => absent ? resolve(null) : reject(new Error('BAD_LEGACY_SAVE'));
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('profiles')) { db.close(); resolve(null); return; }
      const tx = db.transaction('profiles', 'readonly');
      const query = tx.objectStore('profiles').get('main');
      query.onsuccess = () => resolve(query.result ?? null);
      tx.oncomplete = () => db.close();
      tx.onabort = () => { db.close(); reject(new Error('BAD_LEGACY_SAVE')); };
      query.onerror = () => reject(new Error('BAD_LEGACY_SAVE'));
    };
  });
}
