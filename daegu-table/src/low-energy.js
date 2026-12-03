import data from './data.js';
import { activeOrders, servingIndices, match, transition, requestProgress, toolStatus, toolTransitions } from './engine.js';

export function lowEnergyOptions(state) {
  const orders = activeOrders(state);
  const ready = orders.filter(order => servingIndices(state, order));
  const pending = orders.filter(order => !ready.includes(order));
  const moves = [];
  const occupied = state.board.flatMap((item, at) => item ? [{ item, at }] : []);
  for (const [i, source] of occupied.entries()) {
    for (const target of occupied.slice(i + 1)) {
      if (match(source.item.itemId, target.item.itemId)) {
        moves.push({ type:'move', at:source.at, to:target.at, instanceId:source.item.instanceId, label:'보드의 재료 합치기' });
      }
    }
  }
  const availableTools = data.episodes.filter(ep => state.purchased.includes(ep.id)).flatMap(ep => ep.toolIds);
  if (availableTools.includes('TL001')) {
    for (const source of occupied.filter(x => x.item.itemId === 'FD004')) {
      moves.push({ type:'tool', toolId:'TL001', at:source.at, instanceId:source.item.instanceId, label:'빚은 만두 굽기 · 에너지 1' });
    }
  }
  const full = state.board.every(Boolean);
  if (!full) {
    if (state.basket) moves.push({ type:'collect', label:'튀김 바스켓에서 건지기' });
    for (const toolId of availableTools) {
      if (toolStatus(state, toolId) !== 'EMPTY' && toolTransitions(state, toolId).some(x => x.action === 'COLLECT_TOOL')) {
        moves.push({ type:'cook', toolId, operation:'COLLECT_TOOL', label:'조리 도구에서 담기' });
      }
    }
  }
  let oneStep;
  if (!ready.length && pending.length) for (const action of moves) {
    try {
      const next = transition(state, action, state.lastObservedAt).state;
      const order = pending.find(card => servingIndices(next, card));
      if (order) { oneStep = { order, label:action.label }; break; }
    } catch {
      // A stale or invalid move is excluded by the same rules used for a real move.
    }
  }
  const challenge = orders.find(order => order.kind === 'challenge');
  const episode = challenge && data.update.episodes.find(ep => ep.id === challenge.episodeIds[0]);
  const missing = challenge && challenge.requirements.flatMap(({itemId,quantity}) =>
    Array(Math.max(0,quantity-state.board.filter(item => item?.itemId===itemId).length)).fill(itemId));
  const artwork = episode && !state.owned.includes(episode.artworkId) && episode.requests.every((req,i)=>
    requestProgress(state,episode.id)[i] || req.orderIds?.includes(challenge.id));
  return { ready, oneStep, full, challenge, missing, artwork };
}
