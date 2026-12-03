import data from './data.js';
import { activeOrders, canUnlock, requestProgress, artEligible, artworkId, episodeTitle, episodes, finished, fresh, generators, items, match, nextPurchase, policy, primaryToolOperation, contentResetStatus, profileVersion, purchaseEnergyReason, saleValue, servingIndices, toolCanLoad, toolStatus, toolTransitions, transition, tutorialHint, upgradeKitchen, toolEnergyCost, spawnEnergyCost, surplusIndices } from './engine.js';
import { lowEnergyOptions } from './low-energy.js';
import { makeAudio } from './audio.js';
import { openKitchenStore } from './storage.js';
import { migrateLegacy, readLegacyKitchen } from './migration.js';

const errors = {
  ENERGY_TWO: '에너지가 2 필요해요.',
  ENERGY_ZERO_ONLY: '이 충전은 에너지가 0일 때 이용할 수 있어요.',
  ENERGY_PACK: '충전 팩을 선택해 주세요.',
  RESERVE_UNAVAILABLE: '꺼낼 보관 에너지나 빈자리가 없어요.',
  ENERGY_COOLDOWN: '아직 다시 충전할 수 없어요.',
  BAD_LEGACY_SAVE: 'STEP 46 v7 저장을 읽을 수 없어요. 원래 저장은 그대로입니다.',
  ALREADY_IMPORTED: '이미 가져온 저장이에요.',
  IMPORT_HAS_PROGRESS: '진행 중인 저장이 있어 가져오기를 취소했어요.',
  BOARD_FULL: '보드가 가득 찼어요. 합성·임시 보관 또는 판매(에너지 1)로 자리를 비우세요.',
  STORAGE_FULL: '임시 보관 2칸이 모두 찼어요.',
  ENERGY_EMPTY: '에너지 0 · 재료 생성·조리·판매는 에너지 1이 필요해요.',
  ENERGY_NEAR_CAP: '에너지 20개를 채울 공간이 생기면 구매할 수 있어요.',
  COINS_LOW: '코인이 부족해요. 단골의 단품 주문으로 코인을 모아 보세요.',
  NO_RECIPE: '합칠 수 없어요. 점선 칸이나 빈칸을 이용하세요.',
  WRONG_TOOL: '이 도구에 넣을 수 없는 재료예요.',
  TOOL_EMPTY: '튀김옷을 입힌 닭똥집을 먼저 넣으세요.',
  TOOL_FULL: '바스켓에 있는 튀김을 먼저 건져 주세요.',
  REQUIREMENTS_MISSING: '요리에 필요한 품목을 모두 보드에 준비하세요.',
  STALE_ITEM: '재료 위치가 바뀌었어요.',
  SAVE_CONFLICT: '다른 화면에서 저장이 바뀌었어요. 최신 진행을 불러왔습니다.',
  SAVE_FAILED: '저장에 실패했어요. 재료와 보상은 유지됩니다. 다시 시도해 주세요.',
  LOCKED: '아직 열리지 않았어요.',
  ORDER_GONE: '이미 제출했거나 주문이 바뀌었어요.'
};
const name = id => items.get(id).name;
const labels = {
  FD004: '빚은 만두', FD005: '구운 만두', FD006: '간장 만두', GZ001: '생 닭똥집',
  GZ002: '손질 닭똥집', GZ003: '튀김옷', GZ004: '튀김옷 입힘', GZ005: '기본 튀김',
  GZ006: '튀김 간장', GZ007: '간장 튀김', GZ008: '세 소스', GZ009: '세 소스 튀김',
  GN003: '닭똥집 상자', GN004: '튀김 재료 선반'
};
const label = id => labels[id] ?? name(id);
const esc = value => String(value).replace(/[&<>"']/g, character => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]
));
const image = (id, css = '') => data.assets[id] ? `<img class="${css}" src="./${data.assets[id]}" alt="" draggable="false">` : '';
const empty = '<span class="empty-mark" aria-hidden="true">+</span>';

export function generatorRail(groups, purchase = '') {
  return `<div class="rail" aria-label="재료 생성기 목록">${groups.map(({ title, buttons }) =>
    `<div class="generator-group"><strong>${esc(title)}</strong><div>${buttons.map(({ id, caption, icon }) => {
      const picture = icon ?? image(id);
      return `<button class="generator" data-generator="${esc(id)}" aria-label="${esc(caption)}" title="${esc(caption)}">${picture}<span>${esc(caption)}</span></button>`;
    }).join('')}</div></div>`).join('')}${purchase}</div>`;
}

const entities = Object.entries(episodeTitle);
const operationNames = { FLIP_TOOL: '뒤집기', SLICE_TOOL: '썰기', STIR_TOOL: '볶기', BRAISE_TOOL: '졸이기',
  SIMMER_TOOL: '끓이기', STEAM_TOOL: '밥 짓기', COLLECT_TOOL: '담기', UNLOAD_TOOL: '재료 빼기' };


export async function boot({ root = document.querySelector('#app'), store, clock = Date.now, random = Math.random } = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  let state;
  try {
    store ??= await openKitchenStore();
    state = await store.load();
    if (!state) {
      const initial = fresh(clock());
      try { await store.commit(null, initial); state = initial; }
      catch (error) {
        if (error.message !== 'SAVE_CONFLICT') throw error;
        state = await store.load();
      }
    }
    const prior = state;
    state = upgradeKitchen(prior, clock());
    if (prior.version !== state.version) {
      try { await store.commit(prior, state); }
      catch (error) {
        if (error.message !== 'SAVE_CONFLICT') throw error;
        const latest = await store.load();
        if (latest?.version !== profileVersion) throw error;
        state = upgradeKitchen(latest, clock());
      }
    }
  } catch {
    root.innerHTML = '<h1>저장을 열지 못했어요</h1><p>같은 주소에서 다시 실행하거나 다른 탭을 닫고 재시도해 주세요.</p><button id="reload">다시 열기</button>';
    root.querySelector('#reload').onclick = () => location.reload();
    return;
  }

  let selected = null;
  let infoKind = '';
  let view = 'kitchen';
  let message = '';
  let newArt = null;
  let busy = false;
  let pointer;
  let suppressClick = false;
  let railScroll = 0;
  let ordersScroll = 0;
  let toolsScroll = 0;
  const audio = makeAudio();

  function orderCard(order) {
    const ready = Boolean(servingIndices(state, order));
    if (order.kind === 'collector') {
      const count = Math.min(order.quantity, surplusIndices(state).length);
      return `<article class="order collector-order" aria-label="${esc(order.title)}">
        <div class="order-meta"><strong>수거인 순덕</strong><span>5 코인</span></div>
        <div class="order-content"><img class="collector-portrait" src="./assets/collector.svg" alt="">
        <span title="${esc(order.dialogue)}">공동주방 수거<br>남는 재료 ${count}/${order.quantity}</span></div>
        <button data-order="${order.id}" ${ready ? '' : 'disabled'}>재료 건네기</button>
        ${ready ? '' : '<button type="button" class="order-help" data-order-help="주문에 필요한 수량을 빼고 남은 재료만 가져가요.">남는 재료 필요</button>'}
      </article>`;
    }
    const stock = new Map();
    for (const item of state.board) {
      if (item) stock.set(item.itemId, (stock.get(item.itemId) ?? 0) + 1);
    }
    const unmet = new Map(stock);
    const missing = order.requirements.flatMap(({itemId, quantity}) => {
      const count = Math.min(unmet.get(itemId) ?? 0, quantity);
      unmet.set(itemId, (unmet.get(itemId) ?? 0) - count);
      return quantity > count ? [name(itemId) + ' ' + (quantity - count) + '개'] : [];
    });
    const hint = !ready && missing.length ? '더 준비 · ' + missing.join(', ') : '';
    const slot = { learning: '기본 주문', challenge: '지정 도전', recent: '단골 주문', older: '이전 음식', flex: '추가 주문' }[order.slot];
    const portrait = order.customerId ?? data.orders.find(entry => entry.episodeId === order.episodeIds[0])?.customerId;
    return `<article class="order" data-order-slot="${esc(order.slot)}" aria-label="${esc(order.title)}">
      <div class="order-meta"><strong>${slot}</strong><span>${order.reward} 코인</span></div>
      <div class="order-content"><div class="customer" title="${esc(order.title)}${order.dialogue ? ' · ' + esc(order.dialogue) : ''}">${image(portrait)}</div>
      <ul aria-label="준비량 / 요구량">${order.requirements.map(({ itemId, quantity }) => {
        const count = Math.min(stock.get(itemId) ?? 0, quantity);
        stock.set(itemId, (stock.get(itemId) ?? 0) - count);
        return `<li data-ready="${count === quantity}" title="${esc(name(itemId))}">
          ${image(itemId)}<b aria-label="${esc(name(itemId))} ${quantity}개 중 ${count}개 준비">${count}/${quantity}</b></li>`;
      }).join('')}</ul></div>
      <button data-order="${order.id}" ${ready ? '' : 'disabled'}>${ready ? (order.requirements.length === 2 ? '납품 가능' : '제출') : '준비 중'}</button>
      ${hint ? `<button type="button" class="order-help" data-order-help="${esc(hint)}" aria-label="${esc(hint)}">${esc(hint)}</button>` : ''}
    </article>`;
  }

  function toolCard(id, active) {
    const target = Boolean(active && toolCanLoad(state, id, active.itemId));
    const status = toolStatus(state, id);
    const transitions = toolTransitions(state, id);
    const load = transitions.filter(step => step.action === 'DROP').map(step => label(step.acceptsItemId));
    const actions = transitions.filter(step => step.action !== 'DROP');
    const collect = actions.some(step => step.action === 'COLLECT_TOOL');
    const artwork = data.assets[id + '_' + status] ? id + '_' + status : id;
    const next = primaryToolOperation(state, id);
    const detail = id === 'TL001' ? '빚은 만두 굽기 · 에너지 1' :
      next ? (operationNames[next] ?? '건지기') + (next === 'COLLECT_TOOL' ? ' · 무료' : ' · 에너지 ' + toolEnergyCost(id)) :
      load.length ? load.join(' · ') + ' 넣기 · 에너지 ' + toolEnergyCost(id) : '튀김옷 입은 재료 선택 · 에너지 1';
    return `<div class="tool-group"><button class="tool" data-tool="${id}" data-status="${status}" data-loaded="${collect || id === 'TL002' && status === 'LOADED'}" data-tool-target="${target}">
      ${image(artwork)}<span><strong>${esc(label(id))}</strong><small>${esc(detail)}</small></span></button>
      ${actions.some(step => step.action === 'UNLOAD_TOOL') ? `<div class="tool-actions">${actions.filter(step => step.action === 'UNLOAD_TOOL').map(step => `<button class="quiet" data-cook-tool="${id}" data-operation="${step.action}">${operationNames[step.action]}</button>`).join('')}</div>` : ''}</div>`;
  }

  function lowEnergyPanel() {
    const plan = lowEnergyOptions(state);
    const guidance = plan.ready.length ? '바로 납품해 코인을 받을 수 있어요.' : plan.oneStep ?
      plan.oneStep.label + ' → ' + plan.oneStep.order.title + ' 납품' : plan.full ?
      '보드가 가득 찼어요. 같은 재료를 합치거나 임시 보관으로 비우세요. 판매에는 에너지 1이 필요해요.' :
      '지금 가진 재료로 조리하거나, 자연 회복을 기다려 재료를 더 꺼내세요.';
    return `<h2>남은 재료로 이어가기</h2><p>${esc(guidance)}</p>
      ${plan.ready.map(order => `<button class="quiet" data-order="${order.id}">${esc(order.title)} 납품 · ${order.reward}코인</button>`).join(' ')}
      ${plan.challenge ? `<h3>지금 열린 지정 도전 · +${policy.energyRewards.challenge}</h3>
      <p>${plan.missing.length ? '보드에서 부족 · ' + esc(plan.missing.map(name).join(', ')) : '지금 납품 가능'}${plan.artwork ? ' · 함께 해금되는 작품 +' + policy.energyRewards.art : ''}</p>` : ''}
      ${!plan.challenge ? '<p>기본 주문 후 지정 도전이 열립니다. 작품별 남은 의뢰는 작품 탭에서 볼 수 있어요.</p>' : ''}
      <div class="hold"><button class="quiet" data-view="kitchen">주방</button><button class="quiet" data-view="tools">도구·보관</button><button class="quiet" data-view="energy">충전 선택지</button></div>`;
  }

  function kitchen() {
    const active = state.board[selected];
    const groups = entities.filter(([id]) => state.purchased.includes(id)).map(([id, title]) => ({
      title,
      buttons: [...generators.values()].filter(generator => generator.episodeId === id)
        .map(generator => ({ id: generator.id, caption: label(generator.id) }))
    }));
    const next = nextPurchase(state);
    const purchase = next && canUnlock(state) ?
      `<button class="unlock" data-action="unlock" data-episode="${next.id}"><strong>${esc(next.title)} 생성기</strong><span>구매 · ${policy.generatorPrices[next.id]}코인</span></button>` : '';

    const low = state.energy <= 5;
    const quickTools = state.purchased.flatMap(ep => episodes.find(entry => entry.id === ep).toolIds)
      .map(id => {
        const status = toolStatus(state,id);
        const artwork = data.assets[id + '_' + status] ? id + '_' + status : id;
        const target = Boolean(active && toolCanLoad(state,id,active.itemId));
        return `<button class="quiet quick-tool" data-tool="${id}" data-status="${status}" data-tool-target="${target}"
          data-loaded="${status !== 'EMPTY'}" aria-label="${esc(name(id))}" title="${esc(name(id))}">${image(artwork)}</button>`;
      }).join('');
    return `<section class="kitchen-screen">
      <section class="orders" aria-label="손님 주문">${activeOrders(state).map(orderCard).join('')}</section>
      <section class="prep" aria-label="조리대 ${state.board.filter(Boolean).length}/30칸">
        <div class="board" aria-label="30칸 보드">${state.board.map((item, index) => {
          const target = Boolean(item && active && index !== selected && match(active.itemId, item.itemId));
          return `<button class="cell" data-cell="${index}" data-item="${item?.itemId ?? ''}" data-merge-target="${target}"
            aria-label="${index + 1}번 칸 · ${item ? esc(name(item.itemId)) : '빈 칸'}"
            aria-pressed="${selected === index}">${item ? image(item.itemId) : ''}</button>`;
        }).join('')}</div>
      </section>
      <div class="kitchen-guide">
        <p id="message" class="kitchen-info" data-notice="${infoKind}" role="status" tabindex="0">${esc(active && infoKind !== 'refused' ? name(active.itemId) + ' · ' + (message || '빈 칸, 같은 재료 또는 도구를 누르세요.') :
        message || tutorialHint(state) || '음식 그림을 누르면 이름이 표시됩니다.')}</p>
        ${low ? `<button class="quiet" data-view="low">재고·보상</button>` : ''}
      </div>
      <div class="supply-row">${generatorRail(groups, purchase + quickTools)}<button class="quiet" data-view="tools" aria-label="모든 조리 도구">도구</button><button class="quiet trash-button" data-action="discard"
        aria-label="선택한 재료 버리기 · 에너지 1" title="재료 버리기 · 에너지 1" ${active ? '' : 'disabled'}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 9v8m4-8v8"/></svg></button></div>
    </section>`;
  }

  function toolsPanel() {
    const active = state.board[selected];
    const hint = tutorialHint(state);
    return `<div class="panel"><h2>조리 도구</h2>
      ${active ? '<p>선택 · ' + esc(name(active.itemId)) + '</p>' : ''}
      <section class="workbench" aria-label="조리 도구">
        ${episodes.filter(entry => state.purchased.includes(entry.id)).flatMap(entry => entry.toolIds).map(id => toolCard(id, active)).join('')}
      </section>
      <section class="hold" aria-label="임시 보관과 판매">
        <strong>임시 보관</strong>
        ${state.storage.map((item, slot) => `<button class="quiet pocket" data-storage="${slot}" aria-label="보관 ${slot + 1} · ${item ? esc(label(item.itemId)) : '빈 칸'}" ${item || active ? '' : 'disabled'}>${item ? image(item.itemId) : '빈칸'}</button>`).join('')}
        ${active ? `<button class="quiet" data-action="sell">판매 +${saleValue(active)}코인 · 에너지 −1</button>` : ''}
        ${state.undo ? '<button class="quiet" data-action="undo">판매 되돌리기</button>' : ''}
      </section>
      ${state.recovery.length ? `<section class="collection recovery"><h2>이전 재료 보관함 · ${state.recovery.length}개</h2>
        ${state.recovery.map(item => `<button class="generator" data-recover="${item.instanceId}">${image(item.itemId)}<span>${esc(label(item.itemId))} 무료 회수</span></button>`).join('')}
      </section>` : ''}
      ${hint ? `<section class="hint"><p>${esc(hint)}</p><button class="quiet" data-action="skip">안내 건너뛰기</button></section>` : ''}</div>`;
  }

  function gallery() {
    return entities.map(([episode, title]) => {
      const id = artworkId(episode);
      const note = data.notes[id];
      const requestLabels = data.update.episodes.find(entry => entry.id === episode).requests.map(request => request.label);
      const requests = requestProgress(state, episode);
      const offered = state.purchased.includes(episode);
      const missions = offered ? '<ol class="mission-list">' + requests.map((done, i) => '<li data-done="' + done + '"><span>' + requestLabels[i] +
        '</span><strong>' + (done ? '완료' : '남음') + '</strong></li>').join('') + '</ol>' : '<p>해당 생성기를 구매하면 의뢰가 열립니다.</p>';
      return `<article class="collection" id="gallery-${id}"><h2>${title} 작품</h2>${state.owned.includes(id) ?
        `${requests.length ? '<p class="gallery-owned">소장 완료</p>' : ''}<img class="artwork" src="./${data.assets[id]}" alt="${title} 의인화 원화">
        <p>${esc(note.proposedCredit ?? '원화·테이스팅 노트 · OFFITA AMON')}</p>
        <h3>${esc(note.title)} · ${esc(note.englishTitle)}</h3>
        <p>${esc(note.series)}</p>
        <dl>${[
          ['색', note.colorProfile], ['음식 분류', note.foodCategory], ['영감', note.inspiration],
          ['테이스팅 노트', note.tastingNotes], ['키워드', note.keywords]
        ].map(([term, value]) => `<dt>${term}</dt><dd>${esc(Array.isArray(value) ? value.join(' · ') : value)}</dd>`).join('')}</dl>
        <p>${esc(note.signoff)}</p><p>배경음 · DAEGU TABLE 게임용 BGM</p>` : requests.length ? `<p class="gallery-progress">골목 의뢰 · ${requests.filter(Boolean).length}/3</p><progress value="${requests.filter(Boolean).length}" max="3" aria-label="골목 의뢰 진행률"></progress>${missions}` :
        `<p>주문 실적 ${state.counts[episode]}/${policy.artRequiredOrders} · 기본 미션 ${finished(state, episode) ? '완료' : '진행 전 또는 진행 중'}</p>
        <button data-art-buy="${id}" ${artEligible(state, episode) ? '' : 'disabled'}>작품 소장 · ${policy.artPrices[id]}코인</button>`}</article>`;
    }).join('');
  }

  function collection() {
    return entities.filter(([id]) => state.purchased.includes(id)).map(([episode, title]) => {
      const prefixes = episodes.find(entry => entry.id === episode).prefixes;
      const found = state.discovered.filter(id => prefixes.some(prefix => id.startsWith(prefix)));
      return `<section class="collection"><h2>${title} 도감</h2><ul class="discoveries">${found.map(id => `<li>${image(id)}${esc(label(id))}</li>`).join('')}</ul></section>`;
    }).join('');
  }

  function energyOptions() {
    const demo = data.cooldownDemo && ['localhost','127.0.0.1'].includes(win.location.hostname);
    const eligible = demo && !contentResetStatus(state,Math.max(clock(),state.lastObservedAt));
    const visitButton = eligible ? '<button class="quiet" data-action="content-start">테스트 · 오피타 작품 둘러보기</button>' : '';

    return `<div class="energy-options">${policy.coinRecovery.packs.map(({ amount, price }) =>
      `<div><button class="quiet" data-action="energy" data-amount="${amount}">+${amount} 에너지 · ${price}코인</button>
      <small data-energy-reason="${amount}"></small></div>`).join('')}
      ${state.energy === 0 ? '<button class="quiet" data-action="free-energy">무료 +5</button>' : ''}
      ${state.energyReserve ? `<button class="quiet" data-action="reserve-energy">보관 ${state.energyReserve} · 꺼내기</button>` : ''}${visitButton}</div>`;
  }

  function render() {
    const previousRail = root.querySelector('.rail');
    const previousTools = root.querySelector('.workbench');
    if (previousTools) toolsScroll = previousTools.scrollLeft;
    if (previousRail) railScroll = previousRail.scrollLeft;
    const focus = root.contains(doc.activeElement) ? { ...doc.activeElement.dataset } : {};
    const previousPanel = root.querySelector('.view-panel');
    const panelScroll = previousPanel?.dataset.view === view ? previousPanel.scrollTop : 0;
    const previousOrders = root.querySelector('.orders');
    if (previousOrders) ordersScroll = previousOrders.scrollLeft;
    const panel = view === 'tools' ? toolsPanel() : view === 'gallery' ? gallery() : view === 'collection' ? collection() :
      view === 'energy' ? `<h2>에너지 충전</h2>${energyOptions()}` : view === 'low' ? lowEnergyPanel() :
      `<h2>메뉴</h2><button class="quiet" data-view="collection">도감</button>
      <h2>설정</h2><button data-setting="musicEnabled">음악 · ${state.settings.musicEnabled ? '켜짐' : '꺼짐'}</button>
      <button data-setting="sfxEnabled">효과음 · ${state.settings.sfxEnabled ? '켜짐' : '꺼짐'}</button>
      <h2>이전 진행</h2><button class="quiet" data-action="legacy-db">이 브라우저의 STEP 46 저장</button>
      <button class="quiet" data-action="legacy-file">STEP 46 JSON 가져오기</button>
      <button class="quiet" data-action="legacy-export">STEP 46 원본 내보내기</button><input type="file" accept=".json,application/json" id="legacy-file" hidden>`;
    root.innerHTML = `<header class="compact-header">
      <div class="resource-row">
        <button class="quiet" data-view="energy" aria-label="에너지 충전"><span aria-hidden="true">⚡</span> <b id="energy">${state.energy}/${policy.energyMax}</b></button>
        <span id="countdown"></span><b id="coins">${state.coins} 코인</b>
        <button class="quiet menu-toggle" data-view="settings" aria-label="메뉴">☰</button>
      </div>
      <nav aria-label="보기">${[['kitchen', '주방'], ['tools', '도구'], ['gallery', newArt ? '작품 ●' : '작품']].map(([id, title]) => `<button class="quiet" data-view="${id}" aria-current="${view === id ? 'page' : 'false'}">${title}</button>`).join('')}</nav>
      </header>
      ${view === 'kitchen' ? kitchen() : `<section class="view-panel" data-view="${view}" aria-label="상세 보기"><p id="message" role="status">${esc(message)}</p>${panel}</section>`}`;
    const orders = root.querySelector('.orders');
    if (orders) orders.scrollLeft = ordersScroll;
    const scrollPanel = root.querySelector('.view-panel');
    if (scrollPanel) scrollPanel.scrollTop = panelScroll;
    const rail = root.querySelector('.rail');
    if (rail) rail.scrollLeft = railScroll;
    const toolsRail = root.querySelector('.workbench');
    if (toolsRail) toolsRail.scrollLeft = toolsScroll;
    const key = Object.keys(focus)[0];
    if (key && focus[key] !== undefined) {
      for (const button of root.querySelectorAll('button')) {
        if (button.dataset[key] === focus[key]) { button.focus({ preventScroll: true }); break; }
      }
    }
    audio.update(state.settings, view === 'gallery');
    updateCountdown();
  }

  function updateCountdown() {
    const countdown = root.querySelector('#countdown');
    if (countdown) countdown.textContent = state.nextCharge === null ? (state.energy > policy.energyMax ? '이전 에너지 보존' : '충전 완료') :
      '다음 충전 ' + Math.max(0, Math.ceil((state.nextCharge - Math.max(clock(), state.lastObservedAt)) / 1000)) + '초';
    for (const pack of policy.coinRecovery.packs) {
      const reason = purchaseEnergyReason(state, pack, clock());
      const note = root.querySelector('[data-energy-reason="' + pack.amount + '"]');
      if (!note) continue;
      if (reason === 'ENERGY_COOLDOWN') {
        const seconds = Math.ceil((state.coinAt + policy.coinRecovery.cooldownMs - Math.max(clock(), state.lastObservedAt)) / 1000);
        note.textContent = '구매 가능까지 ' + Math.floor(seconds / 60) + '분 ' + (seconds % 60) + '초';
      } else note.textContent = errors[reason] ?? '';
      note.previousElementSibling.disabled = Boolean(reason);
    }
  }

  const feedbackTimers = new Set();

  function showFeedback(before, action, cue, served, toolFeedback, readyIds, failure) {
    const reduced = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cleanups = [];
    const mark = (element, kind) => {
      if (!element) return;
      const token = String(state.revision);
      element.dataset.feedback = kind;
      element.dataset.feedbackCommit = token;
      cleanups.push(() => {
        if (element.dataset.feedbackCommit !== token) return;
        delete element.dataset.feedback;
        delete element.dataset.feedbackCommit;
      });
    };
    const at = index => root.querySelector(`[data-cell="${index}"]`);
    const result = state.board.findIndex((item, index) => item && item.instanceId !== before.board[index]?.instanceId);
    if (action.type === 'spawn') mark(at(result), 'spawn');
    if (cue === 'merge') {
      mark(at(action.at), 'merge-source');
      mark(at(action.to), 'merge-result');
    }
    if (toolFeedback) {
      const { id, kind } = toolFeedback;
      for (const el of root.querySelectorAll(`[data-tool="${id}"],[data-cook-tool="${id}"]`)) mark(el, kind);
      if (result >= 0) mark(at(result), kind === 'cook' ? 'plated' : kind);
      if (action.type === 'tool' && result < 0) mark(at(action.at), 'merge-source');
    }
    for (const id of readyIds ?? []) mark(root.querySelector(`[data-order="${id}"]`), 'ready');
    if (failure) {
      const target = action.toolId ?? (action.type === 'collect' ? 'TL002' : null);
      if (target) {
        for (const el of root.querySelectorAll(`[data-tool="${target}"]`)) mark(el, 'refused');
      } else if (action.type === 'spawn') mark(root.querySelector(`[data-generator="${action.id}"]`), 'refused');
      else if (action.type === 'move') mark(at(action.to), 'refused');
      else if (action.type === 'order') mark(root.querySelector(`[data-order="${action.id}"]`), 'refused');
    }
    // A reused slot can already contain a different guest. The receipt belongs in the information line.
    if (served) mark(root.querySelector('#message'), 'served');
    if (cleanups.length) {
      const timer = win.setTimeout(() => {
        feedbackTimers.delete(timer);
        for (const clean of cleanups) clean();
      }, served ? 1600 : reduced ? 850 : 570);
      feedbackTimers.add(timer);
    }
  }

  function rejectAction(action, reason) {
    const next = errors[reason] ?? errors.SAVE_FAILED;
    if (infoKind === 'refused' && message === next) return;
    infoKind = 'refused';
    message = next;
    render();
    showFeedback(state, action, null, null, null, [], true);
  }

  function describeTool(before, action, cue) {
    if (!['tool', 'collect', 'cook'].includes(action.type)) return null;
    const id = action.toolId ?? 'TL002';
    const receive = action.type === 'collect' || action.operation === 'COLLECT_TOOL';
    const unload = action.operation === 'UNLOAD_TOOL';
    const kind = receive || unload ? 'collect' :
      action.type === 'tool' && !['TL001', 'TL002'].includes(id) ? 'load' : 'cook';
    const plated = kind === 'cook' && state.board.some((item, index) => item && item.instanceId !== before.board[index]?.instanceId);
    const phase = receive ? 'plate' : kind === 'load' ? 'load' : plated ? 'finish' : 'cook';
    const sound = /^TL00[1-5]$/.test(id) && !unload ? 'SFX75_' + id + '_' + phase : cue;
    return { id, kind, sound };
  }

  async function act(action) {
    if (busy) return;
    busy = true;
    root.setAttribute('aria-busy', 'true');
    let draft;
    const before = state;
    const orders = action.type === 'order' ? activeOrders(before) : [];
    const orderIndex = orders.findIndex(entry => entry.id === action.id);
    const served = orderIndex >= 0 ? {...orders[orderIndex], index: orderIndex} : null;
    try {
      try {
        draft = action.type === 'import' ? { state: migrateLegacy(state, action.legacy, clock()) } :
          transition(state, action, clock(), random);
      }
      catch (error) { rejectAction(action, error.message); return; }
      if (draft.state === state) return;
      try {
        await store.commit(state, draft.state);
      } catch (error) {
        if (error.message === 'SAVE_CONFLICT') {
          try {
            const latest = await store.load();
            if (latest?.version !== profileVersion) throw new Error('INVALID_SAVE');
            state = upgradeKitchen(latest, clock());
            selected = null;
            infoKind = '';
            rejectAction(action, 'SAVE_CONFLICT');
          } catch { rejectAction(action, 'SAVE_FAILED'); }
        } else rejectAction(action, 'SAVE_FAILED');
        return;
      }
      const awardedArt = action.type !== 'import' && draft.state.owned.find(id => !before.owned.includes(id));
      const awardedChallenge = served?.kind === 'challenge';
      newArt = draft.state.owned.find(id => !before.owned.includes(id)) ?? newArt;
      state = draft.state;
      if (action.type !== 'tick') {
        infoKind = served ? 'receipt' : '';
        selected = null;
        message = ({ order: (served?.kind === 'collector' ? '재료 수거 완료' : '납품 완료') + (served ? ' · +' + served.reward + '코인' : ''), unlock: episodeTitle[state.purchased.at(-1)] + ' 주문이 열렸어요.',
          discard: '재료를 버렸어요 · 에너지 −1', sell: '판매 완료 · 에너지 −1 · 되돌리기 가능', undo: '판매를 되돌렸어요.',
          import: '이전 진행을 가져왔어요.', art: '작품을 소장했어요.', energy: '에너지를 충전했어요.', 'reserve-energy': '보관 에너지를 꺼냈어요.', 'free-energy': '무료 에너지 5개를 받았어요.' })[action.type] ?? '';
      }
      if (action.type === 'spawn') {
        const { itemId } = state.board.find((item, i) => item && item.instanceId !== before.board[i]?.instanceId);
        message = name(itemId) + ' 생성 · 에너지 −' + spawnEnergyCost(itemId);
      }
      if (draft.cue === 'merge') message = name(state.board[action.to].itemId) + ' 합성 완료';
      if (action.type === 'tool') {
        const next = primaryToolOperation(state, action.toolId);
        message = draft.cue === 'pan' || draft.cue === 'collect' ? '조리 완료 · 에너지 −1' :
          '재료 투입 · 에너지 −' + toolEnergyCost(action.toolId) + (next ? ' · 도구 한 번 더' : ' · 다음 재료를 넣으세요.');
      }
      if (action.type === 'collect' || action.operation === 'COLLECT_TOOL') message = '회수 완료 · 조리품이 빈칸에 생겼어요.';
      else if (action.operation === 'UNLOAD_TOOL') message = '재료를 빈칸으로 돌려놓았어요.';
      else if (action.type === 'cook') message = (operationNames[action.operation] ?? '조리') + ' 완료 · 에너지 −' + toolEnergyCost(action.toolId) +
        (primaryToolOperation(state, action.toolId) === 'COLLECT_TOOL' ? ' · 회수 대기: 빈칸을 비우세요.' : ' · 조리품을 담았어요.');
      if (draft.energyReward) {
        const sources = [];
        if (awardedChallenge) sources.push('도전 +' + policy.energyRewards.challenge);
        if (awardedArt) sources.push('작품 +' + (draft.energyReward - (awardedChallenge ? policy.energyRewards.challenge : 0)));
        if (sources.length) {
          const reserved = state.energyReserve - before.energyReserve;
          if (reserved > 0) sources.push('보관 +' + reserved);
          message += (message ? ' · ' : '') + sources.join(' · ');
          infoKind = 'reward';
        }
      }
      const previousReady = new Map(activeOrders(before).map(order => [order.id, Boolean(servingIndices(before, order))]));
      const readyIds = ['tick', 'import'].includes(action.type) ? [] :
        activeOrders(state).filter(order => order.requirements.length === 2 &&
          previousReady.get(order.id) === false && servingIndices(state, order)).map(order => order.id);
      const toolFeedback = describeTool(before, action, draft.cue);
      render();
      showFeedback(before, action, draft.cue, served, toolFeedback, readyIds);
      audio.play(awardedArt ? 'SFX75_art' : awardedChallenge ? 'SFX75_challenge' : toolFeedback?.sound ?? draft.cue);
      if (action.type === 'content-start') win.location.assign('./offita.html#' + action.nonce);
    } finally {
      busy = false;
      root.removeAttribute('aria-busy');
    }
  }

  function targetAction(from, destination) {
    const item = state.board[from];
    if (!item) return;
    if (destination.dataset.tool) return act({ type: 'tool', at: from, instanceId: item.instanceId, toolId: destination.dataset.tool });
    const to = Number(destination.dataset.cell);
    if (from !== to) return act({ type: 'move', at: from, instanceId: item.instanceId, to });
  }

  root.addEventListener('click', event => {
    if (suppressClick) { suppressClick = false; return; }
    if (busy) return;
    audio.activate(event);
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    const d = button.dataset;
    if (d.cell !== undefined) {
      const index = Number(d.cell);
      if (selected !== null && selected !== index) return void targetAction(selected, button);
      infoKind = '';
      selected = selected === index || !state.board[index] ? null : index;
      render();
      const tool = root.querySelector('[data-tool-target="true"]');
      if (tool) {
        const rail = root.querySelector('.supply-row .rail');
        if (rail) rail.scrollLeft += tool.getBoundingClientRect().left - rail.getBoundingClientRect().left;
      }
    } else if (d.tool) {
      if (selected !== null) return void targetAction(selected, button);
      const operation = primaryToolOperation(state, d.tool);
      if (operation) return void act(d.tool === 'TL002' ? { type: 'collect' } : { type: 'cook', toolId: d.tool, operation });
      if (view === 'kitchen' && d.tool !== 'TL001') view = 'tools';
      message = d.tool === 'TL001' ? '빚은 만두를 고르고 프라이팬을 누르세요.' : '재료를 먼저 고르고 도구를 누르세요.';
      render();
    } else if (d.orderHelp) {
      selected = null;
      infoKind = '';
      message = d.orderHelp;
      render();
    } else if (d.cookTool) void act({ type: 'cook', toolId: d.cookTool, operation: d.operation });
    else if (d.recover) void act({ type: 'recover', instanceId: Number(d.recover) });
    else if (d.generator) void act({ type: 'spawn', id: d.generator });
    else if (d.order) void act({ type: 'order', id: d.order });
    else if (d.storage !== undefined) {
      const slot = Number(d.storage);
      const item = state.storage[slot];
      if (item) void act({ type: 'retrieve', slot, instanceId: item.instanceId });
      else if (state.board[selected]) void act({ type: 'stash', slot, at: selected, instanceId: state.board[selected].instanceId });
    } else if (d.action) {
      if (d.action === 'content-start') {
        if (data.cooldownDemo && ['localhost','127.0.0.1'].includes(win.location.hostname))
          void act({type:'content-start',nonce:win.crypto.randomUUID()});
      } else if (d.action === 'legacy-file') {
        const input = root.querySelector('#legacy-file');
        input.addEventListener('change', async () => {
          if (!input.files[0]) return;
          try { await act({ type: 'import', legacy: JSON.parse(await input.files[0].text()) }); }
          catch { message = errors.BAD_LEGACY_SAVE; render(); }
        }, { once: true });
        input.click();
      } else if (d.action === 'legacy-db' || d.action === 'legacy-export') {
        void readLegacyKitchen().then(legacy => {
          if (!legacy) {
            message = '이 주소에 STEP 46 저장이 없어요. JSON 파일을 가져올 수 있습니다.';
            render();
            return;
          }
          if (d.action === 'legacy-db') return act({ type: 'import', legacy });
          const file = new win.Blob([JSON.stringify(legacy, null, 2)], { type: 'application/json' });
          const url = win.URL.createObjectURL(file);
          const link = doc.createElement('a');
          link.href = url;
          link.download = 'DAEGU_TABLE_STEP46_V7.json';
          doc.body.append(link);
          link.click();
          link.remove();
          win.setTimeout(() => win.URL.revokeObjectURL(url), 60000);
        }).catch(() => { message = errors.BAD_LEGACY_SAVE; render(); });
      } else if (['sell','discard'].includes(d.action)) {
        const item = state.board[selected];
        if (item) void act({ type: d.action, at: selected, instanceId: item.instanceId });
      } else void act({ type: d.action, episodeId: d.episode, amount: Number(d.amount) });
    } else if (d.artBuy) void act({ type: 'art', id: d.artBuy });
    else if (d.setting) void act({ type: 'settings', key: d.setting });
    else if (d.view) {
      const artwork = d.view === 'gallery' ? newArt : null;
      if (artwork) newArt = null;
      infoKind = '';
      view = d.view;
      if (!['kitchen','tools'].includes(view)) selected = null;
      message = '';
      render();
      if (artwork) root.querySelector('#gallery-' + artwork)?.scrollIntoView({ block: 'start' });
    }
  });

  const input = new AbortController();
  const listen = { signal: input.signal };
  root.addEventListener('pointerdown', event => {
    suppressClick = false;
    const source = event.target.closest('[data-cell]');
    if (!busy && event.isPrimary && event.button === 0 && source && state.board[source.dataset.cell]) {
      const at = Number(source.dataset.cell);
      pointer = { id: event.pointerId, source: at, instance: state.board[at].instanceId, x: event.clientX, y: event.clientY };
      // Keep drag events on the board even when the finger leaves its first tile.
      if (event.isTrusted) source.setPointerCapture(event.pointerId);
    }
  }, listen);

  function drawDragTargets(at) {
    const source = state.board[at];
    for (const button of root.querySelectorAll('[data-cell]')) {
      const cell = Number(button.dataset.cell);
      const target = state.board[cell];
      const compatible = Boolean(target && cell !== at && match(source.itemId, target.itemId));
      button.dataset.mergeTarget = String(compatible);

    }
    for (const tool of root.querySelectorAll('[data-tool]')) {
      tool.dataset.toolTarget = String(toolCanLoad(state, tool.dataset.tool, source.itemId));
    }

  }

  win.addEventListener('pointermove', event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    if (!pointer.moved) {
      if (Math.hypot(pointer.x - event.clientX, pointer.y - event.clientY) < 14) return;
      pointer.moved = true;
      drawDragTargets(pointer.source);
      const source = root.querySelector(`[data-cell="${pointer.source}"]`);
      const sprite = source?.querySelector('img');
      if (sprite) {
        const { width, height } = sprite.getBoundingClientRect();
        pointer.preview = sprite.cloneNode(false);
        pointer.preview.className = 'drag-preview';
        pointer.preview.setAttribute('aria-hidden', 'true');
        Object.assign(pointer.preview.style, { width: width + 'px', height: height + 'px' });
        source.dataset.dragSource = 'true';
        doc.body.append(pointer.preview);
      }
    }
    if (pointer.preview) {
      pointer.preview.style.left = event.clientX + 'px';
      pointer.preview.style.top = event.clientY + 'px';
    }
    const hit = doc.elementFromPoint(event.clientX, event.clientY)?.closest('[data-cell], [data-tool]');
    const source = state.board[pointer.source];
    let allowed = false;
    if (source && hit && root.contains(hit)) {
      if (hit.dataset.tool) allowed = toolCanLoad(state, hit.dataset.tool, source.itemId);
      else {
        const slot = Number(hit.dataset.cell);
        allowed = slot !== pointer.source && (!state.board[slot] || Boolean(match(source.itemId, state.board[slot].itemId)));
      }
    }
    if (pointer.target) delete pointer.target.dataset.dropTarget;
    pointer.target = allowed ? hit : null;
    if (pointer.target) pointer.target.dataset.dropTarget = 'true';
  }, listen);
  win.addEventListener('pointercancel', event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const moved = pointer.moved;
    pointer.preview?.remove();
    pointer = null;
    if (moved) render();
  }, listen);
  win.addEventListener('pointerup', event => {
    if (!pointer || event.pointerId !== pointer.id) return;
    const start = pointer;
    start.preview?.remove();
    root.querySelector('[data-drag-source]')?.removeAttribute('data-drag-source');
    if (start.target) delete start.target.dataset.dropTarget;
    pointer = null;
    if (!start.moved && Math.hypot(start.x - event.clientX, start.y - event.clientY) < 14) return;
    suppressClick = true;
    const target = doc.elementFromPoint(event.clientX, event.clientY)?.closest('[data-cell], [data-tool]');
    const valid = state.board[start.source]?.instanceId === start.instance && root.contains(target);
    if (valid && target.dataset.cell !== String(start.source)) {
      audio.activate(event);
      void targetAction(start.source, target);
    } else render();
  }, listen);

  render();
  const timer = setInterval(() => {
    updateCountdown();
    if (!pointer && state.nextCharge !== null && clock() >= state.nextCharge) void act({ type: 'tick' });
  }, 500);
  return { stop() { pointer?.preview?.remove(); clearInterval(timer); for (const id of feedbackTimers) win.clearTimeout(id); feedbackTimers.clear(); input.abort(); } };
}
