import data from './data.js';

export const policy = data.policy;
export const items = new Map(data.items.map(item => [item.id, item]));
export const generators = new Map(data.generators.map(generator => [generator.id, generator]));
export const episodes = data.episodes;
export const episodeTitle = Object.fromEntries(episodes.map(({ id, title }) => [id, title]));
const basic = Object.fromEntries(episodes.map(({ id }) => [id, data.orders.filter(order => order.episodeId === id)]));
const recipes = data.rules.filter(rule => ['merge2', 'recipe'].includes(rule.kind));
export const phases = new Map(data.tools.filter(tool => tool.transitions).map(tool => [tool.id, tool]));
const pan = data.rules.find(rule => rule.id === 'MR005');
const basketRecipe = data.tools.find(tool => tool.id === 'TL002');
const initialTools = () => Object.fromEntries([...phases.keys()].map(id => [id, { status: 'EMPTY', inputs: [] }]));
const perEpisode = initial => Object.fromEntries(episodes.map(({id}) => [id, initial]));
const tutorialSteps = Object.fromEntries(episodes.map(({id}, index) =>
  [id, data.steps.slice(index === 0 ? 0 : 8 + (index - 1) * 7, 8 + index * 7)]));
const reject = code => { throw new Error(code); };

const update = data.update;
const featured = new Map(update.episodes.map(episode => [episode.id, episode]));
const updateDefaults = () => ({
  energyReserve: 0, challenges: [], requestDeliveries: [], freeAt: null, coinAt: null,
  normal: { position: 0, middle: 0, debt: 0, streak: 0, signature: null, used: {}, introductions: [] }
});

export function fresh(now) {
  return {
    version: update.profileVersion, profileId: crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''), revision: 0,
    board: Array(policy.boardSize).fill(null), storage: Array(policy.storageSize).fill(null),
    basket: null, nextItem: 1, nextOrder: 1, undo: null,
    energy: policy.energyMax, nextCharge: null, lastObservedAt: now, coins: 0,
    ...updateDefaults(), purchased: ['EP01'], completed: [], discovered: [], owned: [],
    counts: perEpisode(0), pity: {}, doubleDone: false,
    recent: null, older: null, flex: null, collector: null, olderCursor: 0, flexCursor: 0,
    tutorial: perEpisode(0), cooking: initialTools(), recovery: [], migrationReceipt: null,
    settings: { musicEnabled: true, sfxEnabled: true, reducedMotion: false }
  };
}

export function upgradeKitchen(state, now = Date.now()) {
  if (!state || ![8, 9, update.profileVersion].includes(state.version) || state.board?.length !== policy.boardSize) reject('INVALID_SAVE');
  const next = {
    ...updateDefaults(), ...state, counts: { ...perEpisode(0), ...state.counts },
    tutorial: { ...perEpisode(0), ...state.tutorial },
    cooking: { ...initialTools(), ...state.cooking }, recovery: state.recovery ?? [],
    migrationReceipt: state.migrationReceipt ?? null, olderCursor: state.olderCursor ?? 0,
    flexCursor: state.flexCursor ?? 0, settings: { reducedMotion: false, ...state.settings }
  };
  if (state.version === 8) {

    issueOrders(next);
    refreshPity(next);
    grantArts(next);
  }
  if (state.version !== update.profileVersion) {
    next.version = update.profileVersion;
    next.revision++;
    next.lastObservedAt = Math.max(next.lastObservedAt, now);
    if (next.energy >= policy.energyMax) next.nextCharge = null;
    else if (next.nextCharge === null || next.nextCharge <= next.lastObservedAt) resetEnergyClock(next, now);
  }
  return next;
}

const nextBasic = (state, episode) => basic[episode].find(order => !state.completed.includes(order.id));
export const finished = (state, episode) => !nextBasic(state, episode);
const lastEpisode = state => state.purchased.at(-1);
export function nextPurchase(state) {
  return episodes.find(entry => !state.purchased.includes(entry.id)) ?? null;
}
export const profileVersion = update.profileVersion;

export function purchaseEnergyReason(state, pack, now) {
  if (!pack) return 'ENERGY_PACK';
  if (state.energy > policy.energyMax - pack.amount) return pack.amount === policy.energyMax ? 'ENERGY_ZERO_ONLY' : 'ENERGY_NEAR_CAP';
  if (state.coinAt !== null && Math.max(state.lastObservedAt, now) - state.coinAt < policy.coinRecovery.cooldownMs) return 'ENERGY_COOLDOWN';
  if (state.coins < pack.price) return 'COINS_LOW';
  return '';
}

function addEnergy(state, amount) {
  state.energy += amount;
  if (state.energy >= policy.energyMax) state.nextCharge = null;
  else if (state.nextCharge === null) resetEnergyClock(state, state.lastObservedAt);
}

function awardEnergy(state, amount) {
  const available = Math.min(amount, Math.max(0, policy.energyMax - state.energy));
  addEnergy(state, available);
  state.energyReserve += amount - available;
}
export function canUnlock(state) {
  const next = nextPurchase(state);
  const current = lastEpisode(state);
  return Boolean(next && finished(state, current) &&
    !featured.get(current)?.challenges.some(card => !state.challenges.includes(card.id)));
}
export function requestProgress(state, episode) {
  return (featured.get(episode)?.requests ?? []).map(request =>
    request.event === 'discover' ? state.discovered.includes(request.itemId) :
      request.orderIds.some(id => state.completed.includes(id) || state.challenges.includes(id)) ||
        state.requestDeliveries.includes(request.id));
}
function grantArts(state) {
  for (const episode of update.episodes) {
    if (state.purchased.includes(episode.id) && !state.owned.includes(episode.artworkId) &&
        requestProgress(state, episode.id).every(Boolean)) state.owned.push(episode.artworkId);
  }
}
export function resetEnergyClock(state, now) {
  state.lastObservedAt = Math.max(state.lastObservedAt, now);
  state.nextCharge = state.energy >= policy.energyMax ? null : state.lastObservedAt + policy.rechargeMs;
}
export const artEligible = (state, episode) => finished(state, episode) && state.counts[episode] >= policy.artRequiredOrders;

function regularOrders(state) {
  const episode = lastEpisode(state);
  const order = nextBasic(state, episode);
  const learning = order ? {
    ...order, episodeIds: [episode], reward: policy.rewardByBasicOrder[basic[episode].indexOf(order)],
    slot: 'learning', kind: 'basic'
  } : null;
  const challengeEpisode = [episode, ...state.purchased.filter(id => id !== episode)].find(id =>
    finished(state, id) && featured.get(id)?.challenges.some(card => !state.challenges.includes(card.id)));
  const challenge = featured.get(challengeEpisode)?.challenges.find(card => !state.challenges.includes(card.id));
  const progress = learning ?? (challenge && {
    id: challenge.id, kind: 'challenge', slot: 'challenge', title: challenge.title,
    episodeIds: [challengeEpisode], reward: challenge.coins, requirements: Object.entries(challenge.items).map(([itemId, quantity]) => ({ itemId, quantity }))
  });
  return [progress, state.older, state.recent, state.flex].filter(Boolean);
}

export function activeOrders(state) {
  return [...regularOrders(state), ...(state.collector ? [state.collector] : [])];
}

// Keep enough copies to fill every visible food order before collecting extras.
export function surplusIndices(state) {
  const reserved = new Map();
  for (const order of regularOrders(state)) {
    for (const { itemId, quantity } of order.requirements)
      reserved.set(itemId, (reserved.get(itemId) ?? 0) + quantity);
  }
  return state.board.flatMap((item, index) => {
    if (!item) return [];
    const count = reserved.get(item.itemId) ?? 0;
    if (!count) return [index];
    reserved.set(item.itemId, count - 1);
    return [];
  });
}

function maybeInviteCollector(state, random) {
  if (state.collector) return;
  const maximum = Math.min(5, surplusIndices(state).length);
  if (maximum < 3 || random() >= .03) return;
  state.collector = {
    id: 'R' + state.nextOrder++, kind: 'collector', slot: 'collector', title: '골목 수거인 순덕',
    dialogue: '남는 재료는 내가 가져갈게요. 골목 공동주방에서 쓸 거예요.',
    episodeIds: [], requirements: [], quantity: 3 + Math.floor(random() * (maximum - 2)), reward: 5
  };
}

const signature = requirements => requirements.map(need => need.itemId + ':' + need.quantity).sort().join(',');
function issueFeatured(state) {
  const current = lastEpisode(state);
  const normal = state.normal;
  const pool = update.normalOrders.filter(card => card.episodes.every(id => state.purchased.includes(id) && finished(state, id)));
  for (const slot of ['older', 'recent', 'flex']) {
    if (state[slot]) continue;
    let candidates = pool.filter(card => slot === 'flex' ? card.episodes.length > 1 && card.episodes.includes(current) :
      card.episodes.length === 1 && (slot === 'older' ? card.episodes[0] !== current : card.episodes[0] === current));
    const quota = 2 + Math.sign(normal.debt);
    if (slot === 'flex' && normal.introductions.length < 2) {
      if (normal.middle >= quota || normal.streak >= 2) continue;
      candidates = candidates.filter(card => card.intermediate && !normal.introductions.includes(card.id));
    }
    if (slot === 'older') {
      const older = state.purchased.filter(id => id !== current && finished(state, id));
      const episode = older[state.olderCursor % older.length];
      candidates = candidates.filter(card => card.episodes[0] === episode);
    }
    if (!candidates.length) continue;
    const active = new Set(Object.values({ older: state.older, recent: state.recent, flex: state.flex }).filter(Boolean).map(order => signature(order.requirements)));
    const ranked = candidates.map(card => {
      const requirements = Object.entries(card.items).map(([itemId, quantity]) => ({ itemId, quantity }));
      return { card, requirements, key: signature(requirements) };
    });
    const distinct = ranked.filter(entry => entry.key !== normal.signature);
    if (!distinct.length) continue;
    const target = normal.middle < quota &&
      (normal.position < quota || 5 - normal.position <= quota - normal.middle);
    distinct.sort((a, b) => {
      const penalty = entry => 8 * (entry.card.intermediate && normal.streak >= 2) +
        4 * (entry.card.intermediate !== target) + 2 * active.has(entry.key);
      return penalty(a) - penalty(b) || (normal.used[a.card.id] ?? 0) - (normal.used[b.card.id] ?? 0);
    });
    const { card, requirements, key } = distinct[0];
    const serial = state.nextOrder++;
    state[slot] = { id: 'R' + serial, templateId: card.id, slot, kind: 'normal',
      title: slot === 'flex' ? '두 접시 손님' : episodeTitle[card.episodes[0]] + ' 단골',
      requirements, episodeIds: card.episodes, reward: card.coins, intermediate: card.intermediate };
    if (slot === 'flex' && normal.introductions.length < 2) normal.introductions.push(card.id);
    normal.signature = key;
    normal.used[card.id] = serial;
    normal.streak = card.intermediate ? normal.streak + 1 : 0;
    normal.position++;
    normal.middle += Number(card.intermediate);
    if (normal.position === 5) {
      normal.debt = Math.max(-5, Math.min(5, normal.debt + 2 - normal.middle));
      normal.position = normal.middle = 0;
    }
  }
}

export function issueOrders(state) {
  issueFeatured(state);
}

export function servingIndices(state, order) {
  if (order.kind === 'collector') {
    const surplus = surplusIndices(state);
    return surplus.length >= order.quantity ? new Set(surplus.slice(0, order.quantity)) : null;
  }
  const slots = new Set();
  for (const { itemId, quantity } of order.requirements) {
    const available = [];
    for (const [index, item] of state.board.entries()) {
      if (item?.itemId === itemId && !slots.has(index)) available.push(index);
      if (available.length === quantity) break;
    }
    if (available.length < quantity) return null;
    for (const index of available) slots.add(index);
  }
  return slots;
}

function targets(state) {
  const stock = [...state.board, ...state.storage, ...state.recovery, state.basket];
  for (const [id, tool] of Object.entries(state.cooking)) {
    const ready = phases.get(id).transitions.find(step => step.fromStatus === tool.status && step.action === 'COLLECT_TOOL');
    if (ready) stock.push({ itemId: ready.outputId });
    else stock.push(...tool.inputs);
  }
  const count = id => stock.filter(item => item?.itemId === id).length;
  const wanted = new Map();
  for (const order of activeOrders(state)) {
    for (const { itemId, quantity } of order.requirements) {
      const need = Math.max(0, quantity - count(itemId));
      for (const choice of data.generationNeeds[itemId] ?? []) {
        const covered = choice.covered.filter(id => id !== itemId).reduce((sum, id) => sum + count(id), 0);
        const remaining = Math.max(0, need - covered) * choice.amount;
        if (count(choice.itemId) < remaining && !wanted.has(choice.generatorId)) {
          wanted.set(choice.generatorId, choice.itemId);
        }
      }
    }
  }
  return wanted;
}

function refreshPity(state) {
  const eligible = new Set(targets(state).values());
  for (const id of Object.keys(state.pity)) {
    if (!eligible.has(id)) delete state.pity[id];
  }
}

function firstEmpty(board) {
  const at = board.indexOf(null);
  if (at < 0) reject('BOARD_FULL');
  return at;
}

function charge(state, now) {
  if (now < state.lastObservedAt) return;
  state.lastObservedAt = now;
  if (state.energy >= policy.energyMax || state.nextCharge === null || now < state.nextCharge) return;
  const minutes = 1 + Math.floor((now - state.nextCharge) / policy.rechargeMs);
  state.energy = Math.min(policy.energyMax, state.energy + minutes);
  state.nextCharge = state.energy === policy.energyMax ? null : state.nextCharge + minutes * policy.rechargeMs;
}

export const toolEnergyCost = id => ['TL003', 'TL004'].includes(id) ? 2 : 1;
export const spawnEnergyCost = id => ['MK001', 'MT001'].includes(id) ? 2 : 1;

function spendEnergy(state, cost = 1) {
  if (state.energy < cost) reject(cost === 2 ? 'ENERGY_TWO' : 'ENERGY_EMPTY');
  state.energy -= cost;
  if (state.nextCharge === null && state.energy < policy.energyMax) resetEnergyClock(state, state.lastObservedAt);
}

function createItem(state, itemId) {
  if (items.get(itemId).discoverable && !state.discovered.includes(itemId)) state.discovered.push(itemId);
  return { itemId, instanceId: state.nextItem++ };
}

function readSlot(state, index, instanceId) {
  const item = state.board[index];
  if (!item || item.instanceId !== instanceId) reject('STALE_ITEM');
  return item;
}

function generate(state, id, random) {
  const generator = generators.get(id);
  if (!generator || !state.purchased.includes(generator.episodeId)) reject('LOCKED');
  const index = firstEmpty(state.board);
  if (!state.energy) reject('ENERGY_EMPTY');
  const target = targets(state).get(id);
  let itemId;
  if (target && (state.pity[target] ?? 0) >= policy.pityAttempt - 1) {
    itemId = target;
  } else {
    let ticket = random() * 100;
    itemId = generator.outputs.find(output => (ticket -= output.weight) < 0).itemId;
  }
  if (target) state.pity[target] = itemId === target ? 0 : (state.pity[target] ?? 0) + 1;
  spendEnergy(state, spawnEnergyCost(itemId));
  state.board[index] = createItem(state, itemId);
}

export function match(a, b) {
  return recipes.find(rule =>
    (rule.inputIds[0] === a && rule.inputIds[1] === b) ||
    (rule.inputIds[1] === a && rule.inputIds[0] === b)
  );
}

function move(state, action) {
  const source = readSlot(state, action.at, action.instanceId);
  if (!Number.isInteger(action.to) || action.to < 0 || action.to >= state.board.length || action.to === action.at) reject('NO_RECIPE');
  const target = state.board[action.to];
  if (!target) state.board[action.to] = source;
  else {
    const rule = match(source.itemId, target.itemId);
    if (!rule) reject('NO_RECIPE');
    state.board[action.to] = createItem(state, rule.outputId);
  }
  state.board[action.at] = null;
  return target ? 'merge' : 'move';
}

export function toolStatus(state, id) {
  return id === 'TL002' ? (state.basket ? 'LOADED' : 'EMPTY') : state.cooking[id]?.status ?? 'EMPTY';
}
export function toolTransitions(state, id) {
  const status = toolStatus(state, id);
  return (phases.get(id)?.transitions ?? []).filter(step => step.fromStatus === status);
}
export function primaryToolOperation(state, id) {
  if (id === 'TL002') return state.basket ? 'COLLECT_TOOL' : null;
  return toolTransitions(state, id).find(step => step.action !== 'DROP' && step.action !== 'UNLOAD_TOOL')?.action ?? null;
}

export function toolCanLoad(state, id, itemId) {
  if (id === 'TL001') return itemId === pan.inputIds[0];
  if (id === 'TL002') return itemId === basketRecipe.acceptsItemId && !state.basket;
  return toolTransitions(state, id).some(step => step.action === 'DROP' && step.acceptsItemId === itemId);
}

function putInTool(state, action) {
  const source = readSlot(state, action.at, action.instanceId);
  const id = action.toolId;
  const owner = episodes.find(episode => episode.toolIds.includes(id));
  if (!owner || !state.purchased.includes(owner.id)) reject('WRONG_TOOL');
  if (id === 'TL002' && state.basket && source.itemId === basketRecipe.acceptsItemId) reject('TOOL_FULL');
  if (!toolCanLoad(state, id, source.itemId)) reject('WRONG_TOOL');
  if (id === 'TL001') {
    state.board[action.at] = createItem(state, pan.outputId);
    return 'pan';
  }
  if (id === 'TL002') {
    state.basket = source;
    state.board[action.at] = null;
    return 'load';
  }
  const step = toolTransitions(state, id).find(move => move.action === 'DROP' && move.acceptsItemId === source.itemId);
  state.cooking[id].inputs.push(source);
  state.cooking[id].status = step.toStatus;
  state.board[action.at] = null;
  return data.toolSounds[id]?.DROP ?? 'load';
}

function advanceTool(state, id, requested) {
  const spec = phases.get(id);
  if (!spec || !state.purchased.includes(spec.episodeId)) reject('WRONG_TOOL');
  const step = toolTransitions(state, id).find(move => move.action === requested && move.action !== 'DROP');
  if (!step) reject('TOOL_EMPTY');
  const slot = state.cooking[id];
  if (requested === 'UNLOAD_TOOL') {
    const item = slot.inputs.at(-1);
    if (!item) reject('TOOL_EMPTY');
    state.board[firstEmpty(state.board)] = item;
    slot.inputs.pop();
  } else if (requested === 'COLLECT_TOOL') {
    state.board[firstEmpty(state.board)] = createItem(state, step.outputId);
    slot.inputs = [];
  }
  slot.status = step.toStatus;
  return data.toolSounds[id]?.[requested] ?? 'move';
}

function submit(state, id, random) {
  const order = activeOrders(state).find(entry => entry.id === id);
  if (!order) reject('ORDER_GONE');
  const indices = servingIndices(state, order);
  if (!indices) reject('REQUIREMENTS_MISSING');
  for (const index of indices) state.board[index] = null;
  state.coins += order.reward;
  if (order.kind === 'collector') {
    state.collector = null;
    return;
  }
  for (const episode of new Set(order.episodeIds)) state.counts[episode]++;
  if (!['basic', 'challenge'].includes(order.kind)) {
    for (const episodeId of order.episodeIds) {
      for (const request of featured.get(episodeId)?.requests ?? []) {
        if (request.normalItemId && !state.requestDeliveries.includes(request.id) &&
            order.requirements.some(need => need.itemId === request.normalItemId)) state.requestDeliveries.push(request.id);
      }
    }
  }
  if (order.kind === 'basic') state.completed.push(id);
  else if (order.kind === 'challenge') state.challenges.push(id);
  else {
    state[order.slot] = null;
    if (order.kind === 'double') state.doubleDone = true;
    if (order.slot === 'older') state.olderCursor++;
    if (order.kind === 'mixed') state.flexCursor++;
  }
  if (state.doubleDone && finished(state, 'EP02') && state.flex?.kind === 'double') state.flex = null;
  issueOrders(state);
  maybeInviteCollector(state, random);
}

export function tutorialHint(state) {
  const ep = lastEpisode(state);
  if (state.tutorial[ep] === -1) return '';
  return tutorialSteps[ep][state.tutorial[ep]]?.instruction ?? '';
}

function advanceTutorial(state) {
  const count = id => state.board.filter(item => item?.itemId === id).length;
  const seen = id => state.discovered.includes(id);
  const completed = id => state.completed.includes(id);
  const dumplingProgress = ['FD002', 'FD003', 'FD004', 'FD005', 'FD006'].some(seen);
  const tests = {
    EP01: [count('FD001') >= 1 || dumplingProgress, count('FD001') >= 2 || dumplingProgress,
      dumplingProgress, seen('FD003'), completed('OR001'), seen('FD004'), seen('FD005'), finished(state, 'EP01')],
    EP02: [seen('GZ002'), seen('GZ004'), Boolean(state.basket) || seen('GZ005'), seen('GZ005'),
      completed('OR004'), completed('OR005'), finished(state, 'EP02')]
  };
  function met(condition) {
    if (condition.any) return condition.any.some(met);
    if (condition.discoveredAny) return condition.discoveredAny.some(seen);
    if (condition.toolState) return toolStatus(state, condition.toolState.toolId) === condition.toolState.status;
    if (condition.orderCompleted) return completed(condition.orderCompleted);
    if (condition.episodeCompleted) return finished(state, condition.episodeCompleted);
    return false;
  }
  for (const ep of state.purchased) {
    const steps = tutorialSteps[ep];
    let index = state.tutorial[ep];
    while (index >= 0 && index < steps.length && (tests[ep] ? tests[ep][index] : met(steps[index].advanceCondition))) index++;
    state.tutorial[ep] = index === steps.length ? -1 : index;
  }
}

export const saleValue = item => items.get(item.itemId).orderable ? 3 : 1;

const dayInKorea = now => Math.floor((now + 9 * 3600000) / 86400000);

export function contentResetStatus(state, now) {
  if (!data.cooldownDemo) return 'DISABLED';
  if (state.coinAt === null || now - state.coinAt >= policy.coinRecovery.cooldownMs) return 'NO_COOLDOWN';
  if (state.contentResetDay === dayInKorea(now)) return 'ALREADY_TODAY';
  return '';
}

export function transition(previous, action, now, random = Math.random) {
  const state = structuredClone(previous);
  charge(state, now);
  let cue = '';
  let energyReward = 0;
  switch (action.type) {
    case 'tick':
      if (state.energy === previous.energy) return { state: previous, cue };
      break;
    case 'spawn':
      generate(state, action.id, random);
      cue = 'spawn';
      break;
    case 'move':
      cue = move(state, action);
      break;
    case 'tool':
      cue = putInTool(state, action);
      spendEnergy(state, toolEnergyCost(action.toolId));
      if (action.toolId === 'TL002') {
        const at = firstEmpty(state.board);
        state.board[at] = createItem(state, basketRecipe.outputId);
        state.basket = null;
        cue = 'collect';
      }
      break;
    case 'collect': {
      if (!state.basket) reject('TOOL_EMPTY');
      const at = firstEmpty(state.board);
      state.board[at] = createItem(state, basketRecipe.outputId);
      state.basket = null;
      cue = 'collect';
      break;
    }
    case 'cook': {
      const { toolId, operation } = action;
      cue = advanceTool(state, toolId, operation);
      if (operation !== 'COLLECT_TOOL' && operation !== 'UNLOAD_TOOL') {
        spendEnergy(state, toolEnergyCost(toolId));
        if (state.board.includes(null) && primaryToolOperation(state, toolId) === 'COLLECT_TOOL') {
          advanceTool(state, toolId, 'COLLECT_TOOL');
        }
      }
      break;
    }
    case 'recover': {
      const index = state.recovery.findIndex(item => item.instanceId === action.instanceId);
      if (index < 0) reject('STALE_ITEM');
      state.board[firstEmpty(state.board)] = state.recovery[index];
      state.recovery.splice(index, 1);
      break;
    }
    case 'stash': {
      const item = readSlot(state, action.at, action.instanceId);
      const slot = action.slot;
      if (!Number.isInteger(slot) || state.storage[slot] !== null) reject('STORAGE_FULL');
      state.storage[slot] = item;
      state.board[action.at] = null;
      break;
    }
    case 'retrieve': {
      const item = state.storage[action.slot];
      if (!item || item.instanceId !== action.instanceId) reject('STALE_ITEM');
      state.board[firstEmpty(state.board)] = item;
      state.storage[action.slot] = null;
      break;
    }
    case 'discard': {
      readSlot(state, action.at, action.instanceId);
      spendEnergy(state);
      state.board[action.at] = null;
      break;
    }
    case 'sell': {
      const item = readSlot(state, action.at, action.instanceId);
      const value = saleValue(item);
      spendEnergy(state);
      state.undo = { item, at: action.at, value, energyCost: 1 };
      state.coins += value;
      state.board[action.at] = null;
      break;
    }
    case 'undo': {
      if (!state.undo) reject('UNDO_UNAVAILABLE');
      const { item, at, value, energyCost } = state.undo;
      if (energyCost) awardEnergy(state, energyCost);
      state.coins -= value;
      state.board[at] = item;
      state.undo = null;
      break;
    }
    case 'order':
      if (activeOrders(state).some(order => order.id === action.id && order.kind === 'challenge')) energyReward = policy.energyRewards.challenge;
      submit(state, action.id, random);
      cue = 'order';
      break;
    case 'unlock': {
      const next = nextPurchase(state);
      if (!canUnlock(state) || next.id !== action.episodeId) reject('LOCKED');
      const price = policy.generatorPrices[next.id];
      if (state.coins < price) reject('COINS_LOW');
      state.coins -= price;
      state.purchased.push(next.id);
      if (state.recent && !state.older) state.older = { ...state.recent, slot: 'older' };
      state.recent = null;
      if (state.flex?.kind === 'normal') state.flex = null;
      issueOrders(state);
      cue = 'reward';
      break;
    }
    case 'free-energy': {
      const rule = policy.freeRecovery;
      if (state.energy !== 0) reject('ENERGY_ZERO_ONLY');
      if (state.freeAt !== null && state.lastObservedAt - state.freeAt < rule.cooldownMs) reject('ENERGY_COOLDOWN');
      firstEmpty(state.board);
      state.freeAt = state.lastObservedAt;
      addEnergy(state, rule.amount);
      break;
    }
    case 'content-start':
    case 'content-return': {
      const timestamp = state.lastObservedAt;
      const reason = contentResetStatus(state, timestamp);
      if (reason) reject(reason);
      if (action.type === 'content-start') {
        if (typeof action.nonce !== 'string' || !/^[a-f0-9-]{36}$/.test(action.nonce)) reject('BAD_VISIT');
        state.contentVisit = { nonce:action.nonce, coinAt:state.coinAt, expires:timestamp+10*60000 };
      } else {
        const visit = state.contentVisit;
        if (!visit || visit.nonce !== action.nonce || visit.coinAt !== state.coinAt || timestamp >= visit.expires)
          reject('BAD_VISIT');
        state.contentResetDay = dayInKorea(timestamp);
        state.contentVisit = null;
        state.coinAt = null;
      }
      break;
    }
    case 'energy': {
      const pack = policy.coinRecovery.packs.find(entry => entry.amount === action.amount);
      const reason = purchaseEnergyReason(state, pack, state.lastObservedAt);
      if (reason) reject(reason);
      state.coins -= pack.price;
      state.coinAt = state.lastObservedAt;
      addEnergy(state, pack.amount);
      break;
    }
    case 'reserve-energy': {
      const amount = Math.min(state.energyReserve, Math.max(0, policy.energyMax - state.energy));
      if (!amount) reject('RESERVE_UNAVAILABLE');
      state.energyReserve -= amount;
      addEnergy(state, amount);
      break;
    }
    case 'art': {
      const episode = Object.keys(episodeTitle).find(id => artworkId(id) === action.id);
      if (featured.has(episode)) reject('LOCKED');
      if (!episode || !artEligible(state, episode) || state.owned.includes(action.id)) reject('LOCKED');
      if (state.coins < policy.artPrices[action.id]) reject('COINS_LOW');
      state.coins -= policy.artPrices[action.id];
      state.owned.push(action.id);
      cue = 'reward';
      break;
    }
    case 'skip':
      state.tutorial[lastEpisode(state)] = -1;
      break;
    case 'settings':
      if (!Object.hasOwn(state.settings, action.key)) reject('LOCKED');
      state.settings[action.key] = !state.settings[action.key];
      break;
    default:
      reject('LOCKED');
  }
  if (!['sell', 'tick', 'settings', 'content-start', 'content-return'].includes(action.type)) state.undo = null;
  advanceTutorial(state);
  grantArts(state);
  energyReward += state.owned.filter(id => !previous.owned.includes(id)).length * policy.energyRewards.art;
  if (energyReward) awardEnergy(state, energyReward);
  refreshPity(state);
  state.revision++;
  return { state, cue, energyReward };
}

export const artworkId = episode => 'ART00' + episode.at(-1);
