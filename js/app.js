/**
 * 四人掼蛋前端交互与双排布渲染控制器
 * 支持：自定义理牌分组（左侧多列堆叠 + 一键整组选牌）、纵列理牌 / 双排展开切换、一键提同花顺、进贡/还贡高亮、折叠聊天面板、WebRTC 4人联机
 */

import {
  clearCustomTurnConfig,
  hasTurnConfigured,
  loadCustomTurnConfig,
  saveCustomTurnConfig,
} from './config.js';
import {
  HAND_TYPES,
  analyzeAllHands,
  findAllStraightFlushes,
  findHints,
  formatLevelLabel,
  getHandLabel,
  getRankPower,
  isLevelCard,
  isWildcard,
  resolvePlay,
  sortCards,
} from './rules.js';
import { GuandanEngine } from './engine.js';
import { NetworkManager } from './network.js';
import { sound } from './sound.js';

const $ = (id) => document.getElementById(id);

// ==================== DOM 引用 ====================
const lobbyView = $('lobby-view');
const tableView = $('table-view');
const inputNickname = $('input-nickname');
const inputRoomCode = $('input-room-code');
const lobbyStatus = $('lobby-status');
const passASelector = $('pass-a-selector');

const btnRoomBadge = $('btn-room-badge');
const roomCodeDisplay = $('room-code-display');
const tableHud = $('table-hud');
const hudOurLevel = $('hud-our-level');
const hudOppLevel = $('hud-opp-level');
const hudLevelRank = $('hud-level-rank');
const hudRuleTag = $('hud-rule-tag');
const iceStatusBadge = $('ice-status-badge');
const btnSound = $('btn-sound');
const btnLeave = $('btn-leave');

const waitingOverlay = $('waiting-overlay');
const waitingRoomCode = $('waiting-room-code');
const waitingRuleLabel = $('waiting-rule-label');
const seatListEl = $('seat-list');
const hostControls = $('host-controls');
const btnStartGame = $('btn-start-game');
const guestWaitingMsg = $('guest-waiting-msg');

const tributeControls = $('tribute-controls');
const tributeHint = $('tribute-hint');
const btnConfirmTribute = $('btn-confirm-tribute');

const playControls = $('play-controls');
const btnPass = $('btn-pass');
const selfHandEl = $('self-hand');
const btnGroupCards = $('btn-group-cards');
const btnUngroupAll = $('btn-ungroup-all');
const btnToggleLayout = $('btn-toggle-layout');
const centerBanner = $('center-banner');

const btnChatToggle = $('btn-chat-toggle');
const chatUnreadDot = $('chat-unread-dot');
const chatPanel = $('chat-panel');
const chatTabs = $('chat-tabs');
const chatLog = $('chat-log');
const chatPresetsEl = $('chat-presets');
const chatForm = $('chat-form');
const chatInput = $('chat-input');
const btnChatClose = $('btn-chat-close');

const gameoverOverlay = $('gameover-overlay');
const gameoverEmblem = $('gameover-emblem');
const gameoverTitle = $('gameover-title');
const gameoverDetail = $('gameover-detail');
const gameoverRanks = $('gameover-ranks');
const btnNextRound = $('btn-next-round');

const turnModal = $('turn-modal');
const turnUrlsInput = $('turn-urls');
const turnUserInput = $('turn-username');
const turnPassInput = $('turn-credential');
const turnForceRelayInput = $('turn-force-relay');

const toastContainer = $('toast-container');

// ==================== 预设发言（纯文字，自然带梗） ====================
const CHAT_PRESETS = {
  talk: [
    '快点出牌，花儿都谢了',
    '对家你先走，我垫后',
    '我有炸，放心冲',
    '别压我，让我顺一张',
    '稳住，这把奔着双下去',
    '这把牌有点散，靠你带飞',
  ],
  taunt: [
    '给阿姨倒一杯卡布奇诺',
    '对面是不是在帮我们理牌',
    '别藏了，同花顺赶紧交出来',
    '下把记得把大王留好进贡',
    '这手接风舒服了',
    '就这牌还想过A呢',
  ],
};

// ==================== 运行状态 ====================
let mode = 'NONE'; // NONE | SOLO | HOST | GUEST
let selectedPassARule = localStorage.getItem('gd_pass_a_rule') || 'standard';
let handLayout = localStorage.getItem('gd_hand_layout') || 'column'; // 'column' | 'rows'
let mySeat = 0;
let currentState = null;
let selectedCardIds = new Set();
let customGroups = []; // Array<number[]> 用户手动理出的牌组（放到左侧一列）
let hintList = [];
let hintCursor = 0;
let sfList = [];
let sfCursor = 0;
let lastBannerTs = 0;

let activeChatTab = 'talk';
let chatMessages = [];
let lastChatSentAt = 0;

let isDraggingCards = false;
let dragSelectTargetState = true;
let lastTouchedCardId = null;

const peerToSeat = new Map();

// ==================== Toast & 特效 ====================
function showToast(msg, duration = 2600) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  toastContainer.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, duration);
}

let bannerTimer = null;
function showBanner(text, isBombFx = false) {
  centerBanner.textContent = text;
  centerBanner.classList.toggle('fx-bomb', isBombFx);
  centerBanner.classList.remove('hidden');

  if (isBombFx) {
    tableView.classList.remove('screen-shake');
    void tableView.offsetWidth;
    tableView.classList.add('screen-shake');
  }

  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    centerBanner.classList.add('hidden');
  }, 2000);
}

// ==================== 聊天面板与消息收发 ====================
function renderChatPresets() {
  const list = CHAT_PRESETS[activeChatTab] || [];
  chatPresetsEl.innerHTML = '';
  for (const text of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-preset-btn';
    btn.textContent = text;
    btn.addEventListener('click', () => {
      sendChatText(text);
      closeChatPanel();
    });
    chatPresetsEl.appendChild(btn);
  }
}

function renderChatLog() {
  chatLog.innerHTML = '';
  if (chatMessages.length === 0) {
    chatLog.innerHTML = '<div class="chat-log-empty">暂无消息，点下方快捷话术或直接打字发言</div>';
    return;
  }
  for (const m of chatMessages) {
    const row = document.createElement('div');
    row.className = 'chat-log-item';
    row.innerHTML = `<span class="chat-sender">${escapeHtml(m.sender)}：</span><span>${escapeHtml(m.text)}</span>`;
    chatLog.appendChild(row);
  }
  chatLog.scrollTop = chatLog.scrollHeight;
}

function appendChatMessage(sender, text) {
  chatMessages.push({ sender, text });
  if (chatMessages.length > 30) chatMessages.shift();
  renderChatLog();
  showToast(`${sender}：${text}`, 3200);
  if (chatPanel.classList.contains('hidden')) {
    chatUnreadDot.classList.remove('hidden');
  }
}

function sendChatText(rawText) {
  const text = String(rawText || '').trim().slice(0, 60);
  if (!text) return;
  const now = Date.now();
  if (now - lastChatSentAt < 600) return;
  lastChatSentAt = now;

  if (mode === 'GUEST') {
    net.sendToHost({ type: 'CHAT', text });
  } else if (mode === 'HOST') {
    const sender = engine.seats[0]?.name || '房主';
    appendChatMessage(sender, text);
    net.broadcast({ type: 'CHAT_MSG', sender, text });
  } else {
    const sender = engine.seats[0]?.name || '我';
    appendChatMessage(sender, text);
  }
}

function openChatPanel() {
  chatPanel.classList.remove('hidden');
  chatUnreadDot.classList.add('hidden');
  renderChatLog();
}

function closeChatPanel() {
  chatPanel.classList.add('hidden');
}

// ==================== 引擎与网络初始化 ====================
const engine = new GuandanEngine((ev) => {
  if (mode === 'SOLO') {
    applyStateSnapshot(engine.getStateForSeat(0), ev);
  } else if (mode === 'HOST') {
    applyStateSnapshot(engine.getStateForSeat(0), ev);
    for (const [peerId, seatIdx] of peerToSeat.entries()) {
      net.sendToPeer(peerId, {
        type: 'STATE',
        state: engine.getStateForSeat(seatIdx),
        event: ev?.type || null,
      });
    }
  }
});

const net = new NetworkManager({
  onIceState: (label, isRelay) => {
    iceStatusBadge.textContent = `ICE: ${label}`;
    iceStatusBadge.classList.toggle('relay', !!isRelay);
  },
  onPeerConnect: () => {},
  onPeerData: (peerId, msg) => {
    if (mode === 'HOST') handleHostReceive(peerId, msg);
    else if (mode === 'GUEST') handleGuestReceive(msg);
  },
  onPeerClose: (peerId) => {
    if (mode === 'HOST') {
      peerToSeat.delete(peerId);
      engine.removePlayerByPeer(peerId);
      showToast('有玩家断开了连接');
    } else if (mode === 'GUEST') {
      showToast('与房主断开连接，已返回大厅', 3500);
      leaveRoom();
    }
  },
  onError: (err) => {
    console.error('[WebRTC Error]', err);
    const tip = err?.type === 'peer-unavailable'
      ? '找不到该房间号，请检查是否输入正确'
      : `联机错误: ${err?.message || err?.type || '未知错误'}`;
    lobbyStatus.textContent = tip;
    showToast(tip, 3500);
  },
});

function handleHostReceive(peerId, msg) {
  if (!msg || !msg.type) return;

  if (msg.type === 'JOIN') {
    if (engine.phase !== 'LOBBY') {
      net.sendToPeer(peerId, { type: 'REJECT', reason: '对局已开始，无法中途加入' });
      return;
    }
    const seatIdx = engine.addPlayer({ name: msg.name, peerId, isAI: false });
    if (seatIdx === -1) {
      net.sendToPeer(peerId, { type: 'REJECT', reason: '房间已满（最多 4 人）' });
      return;
    }
    peerToSeat.set(peerId, seatIdx);
    showToast(`${msg.name} 加入了房间`);
    net.sendToPeer(peerId, {
      type: 'WELCOME',
      seat: seatIdx,
      state: engine.getStateForSeat(seatIdx),
    });
    return;
  }

  const seatIdx = peerToSeat.get(peerId);
  if (seatIdx === undefined) return;

  if (msg.type === 'PLAY') {
    const res = engine.handlePlay(seatIdx, msg.cardIds);
    if (!res.ok) net.sendToPeer(peerId, { type: 'TOAST', message: res.reason });
  } else if (msg.type === 'PASS') {
    const res = engine.handlePass(seatIdx);
    if (!res.ok) net.sendToPeer(peerId, { type: 'TOAST', message: res.reason });
  } else if (msg.type === 'TRIBUTE') {
    const res = engine.handleTribute(seatIdx, msg.cardId);
    if (!res.ok) net.sendToPeer(peerId, { type: 'TOAST', message: res.reason });
  } else if (msg.type === 'RETURN_TRIBUTE') {
    const res = engine.handleReturnTribute(seatIdx, msg.cardId);
    if (!res.ok) net.sendToPeer(peerId, { type: 'TOAST', message: res.reason });
  } else if (msg.type === 'CHAT') {
    const text = String(msg.text || '').trim().slice(0, 60);
    if (!text) return;
    const sender = engine.seats[seatIdx]?.name || '牌友';
    appendChatMessage(sender, text);
    net.broadcast({ type: 'CHAT_MSG', sender, text });
  }
}

function handleGuestReceive(msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'REJECT') {
    showToast(msg.reason || '无法加入房间', 3500);
    leaveRoom();
  } else if (msg.type === 'WELCOME') {
    mySeat = msg.seat;
    enterTableUI(net.roomCode);
    applyStateSnapshot(msg.state, { type: 'WELCOME' });
  } else if (msg.type === 'STATE') {
    applyStateSnapshot(msg.state, { type: msg.event });
  } else if (msg.type === 'CHAT_MSG') {
    appendChatMessage(msg.sender || '牌友', msg.text || '');
  } else if (msg.type === 'TOAST') {
    showToast(msg.message, 3000);
  }
}

// ==================== 房间流程 ====================
function getNickname() {
  const val = inputNickname.value.trim();
  if (val) {
    localStorage.setItem('gd_nickname', val);
    return val;
  }
  return `牌友${Math.floor(100 + Math.random() * 900)}`;
}

function enterTableUI(roomCode) {
  lobbyView.classList.add('hidden');
  tableView.classList.remove('hidden');
  btnLeave.classList.remove('hidden');
  if (roomCode) {
    btnRoomBadge.classList.remove('hidden');
    roomCodeDisplay.textContent = roomCode;
    waitingRoomCode.textContent = roomCode;
  } else {
    btnRoomBadge.classList.add('hidden');
  }
}

function leaveRoom() {
  net.destroy();
  peerToSeat.clear();
  engine.resetAll(selectedPassARule);
  mode = 'NONE';
  currentState = null;
  selectedCardIds.clear();
  customGroups = [];
  chatMessages = [];
  closeChatPanel();
  chatUnreadDot.classList.add('hidden');
  renderChatLog();

  tableView.classList.add('hidden');
  waitingOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  btnRoomBadge.classList.add('hidden');
  btnLeave.classList.add('hidden');
  tableHud.classList.add('hidden');
  lobbyView.classList.remove('hidden');
  lobbyStatus.textContent = '';
}

function copyInviteLink() {
  if (!net.roomCode) return;
  const url = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(net.roomCode)}`;
  navigator.clipboard?.writeText(url).then(
    () => showToast(`已复制邀请链接（房间号 ${net.roomCode}）`),
    () => showToast(`房间号：${net.roomCode}，请手动分享`)
  );
}

// ==================== 自定义理牌逻辑 ====================
function pruneCustomGroups(hand, levelRank) {
  const cardMap = new Map(hand.map((c) => [c.id, c]));
  const nextGroups = [];
  for (const grp of customGroups) {
    const alive = grp.filter((id) => cardMap.has(id));
    if (alive.length < 2) continue;
    const all = analyzeAllHands(alive.map((id) => cardMap.get(id)), levelRank);
    if (all.length > 0) {
      nextGroups.push(alive);
    }
  }
  customGroups = nextGroups;
}

function syncGroupButtonsState() {
  if (!currentState || currentState.phase === 'LOBBY') {
    btnGroupCards.classList.remove('gold', 'ready');
    btnUngroupAll.classList.add('hidden');
    return;
  }
  const chosen = currentState.myHand.filter((c) => selectedCardIds.has(c.id));
  const valid =
    chosen.length >= 2 &&
    analyzeAllHands(chosen, currentState.levelRank).length > 0;
  btnGroupCards.classList.toggle('gold', valid);
  btnGroupCards.classList.toggle('ready', valid);
  btnUngroupAll.classList.toggle('hidden', customGroups.length === 0);
}

function handleGroupSelectedCards() {
  if (!currentState || currentState.phase === 'LOBBY') return;
  const chosen = currentState.myHand.filter((c) => selectedCardIds.has(c.id));
  if (chosen.length < 2) {
    showToast('请先选中至少 2 张符合规则的牌型再点「理牌」');
    return;
  }
  const all = analyzeAllHands(chosen, currentState.levelRank);
  if (all.length === 0) {
    showToast('所选牌不符合掼蛋牌型规则，无法理成一组');
    return;
  }

  const pickedSet = new Set(chosen.map((c) => c.id));
  const cardMap = new Map(currentState.myHand.map((c) => [c.id, c]));
  customGroups = customGroups
    .map((grp) => grp.filter((id) => !pickedSet.has(id)))
    .filter(
      (grp) =>
        grp.length >= 2 &&
        analyzeAllHands(grp.map((id) => cardMap.get(id)), currentState.levelRank).length > 0
    );

  const sortedIds = sortCards(chosen, currentState.levelRank).map((c) => c.id);
  customGroups.push(sortedIds);

  selectedCardIds.clear();
  sound.select();
  const label = getHandLabel(all[0]) || '牌组';
  showToast(`已将「${label}」理到左侧第 ${customGroups.length} 列`);
  renderAll();
}

// ==================== 状态渲染 ====================
function applyStateSnapshot(state, ev) {
  if (ev?.type === 'ROUND_START' || ev?.type === 'TRIBUTE_START' || ev?.type === 'RESIST_TRIBUTE') {
    customGroups = [];
  }

  currentState = state;
  mySeat = state.mySeat;
  hintList = [];
  hintCursor = 0;
  sfList = [];
  sfCursor = 0;

  const myIds = new Set(state.myHand.map((c) => c.id));
  for (const id of Array.from(selectedCardIds)) {
    if (!myIds.has(id)) selectedCardIds.delete(id);
  }
  pruneCustomGroups(state.myHand, state.levelRank);

  if (state.tributePrompt?.needMe && state.tributePrompt.mode === 'TRIBUTE') {
    if (selectedCardIds.size === 0 && state.tributePrompt.validIds.length > 0) {
      selectedCardIds.add(state.tributePrompt.validIds[0]);
    }
  }

  if (ev?.type === 'PASS') sound.pass();
  else if (ev?.type === 'JIEFENG') sound.jiefeng();
  else if (ev?.type === 'TRIBUTE_START' || ev?.type === 'RETURN_TRIBUTE_START') sound.tribute();
  else if (ev?.type === 'PLAY') {
    const t = state.lastPlay?.analysis?.type;
    if (t === HAND_TYPES.STRAIGHT_FLUSH) sound.straightFlush();
    else if (t === HAND_TYPES.BOMB || t === HAND_TYPES.FOUR_KINGS) sound.bomb();
    else sound.play();
  } else if (ev?.type === 'ROUND_OVER' && state.roundSummary) {
    const myTeam = mySeat % 2;
    if (state.roundSummary.winTeam === myTeam) sound.win();
    else sound.lose();
  }

  if (state.bannerEvent && state.bannerEvent.ts !== lastBannerTs) {
    lastBannerTs = state.bannerEvent.ts;
    const isBombFx = /炸弹|天王炸|同花顺/.test(state.bannerEvent.text);
    showBanner(state.bannerEvent.text, isBombFx);
  }

  renderAll();
}

function renderAll() {
  if (!currentState) return;
  const st = currentState;

  if (st.phase === 'LOBBY') {
    waitingOverlay.classList.remove('hidden');
    tableHud.classList.add('hidden');
    gameoverOverlay.classList.add('hidden');
    renderWaitingLobby(st);
  } else {
    waitingOverlay.classList.add('hidden');
    tableHud.classList.remove('hidden');
    renderHud(st);
  }

  const rightIdx = (mySeat + 1) % 4;
  const topIdx = (mySeat + 2) % 4;
  const leftIdx = (mySeat + 3) % 4;

  renderSeatBox('top', st.seats[topIdx], topIdx, st, false);
  renderSeatBox('left', st.seats[leftIdx], leftIdx, st, true);
  renderSeatBox('right', st.seats[rightIdx], rightIdx, st, true);
  renderSelf(st.seats[mySeat], mySeat, st);

  if ((st.phase === 'ROUND_OVER' || st.phase === 'MATCH_OVER') && st.roundSummary) {
    renderGameOver(st);
  } else {
    gameoverOverlay.classList.add('hidden');
  }
}

function renderHud(st) {
  const myTeam = mySeat % 2;
  const oppTeam = 1 - myTeam;
  hudOurLevel.textContent = formatLevelLabel(st.teamLevels[myTeam]);
  hudOppLevel.textContent = formatLevelLabel(st.teamLevels[oppTeam]);
  hudLevelRank.textContent = formatLevelLabel(st.levelRank);

  let ruleText = st.passARule === 'standard' ? '标准过A' : '简化过A';
  if (st.levelRank === 14 && st.passARule === 'standard') {
    const tries = st.aAttempts[st.bankerTeam] || 0;
    ruleText = `打A (${tries + 1}/3)`;
  }
  hudRuleTag.textContent = ruleText;
}

function renderWaitingLobby(st) {
  waitingRuleLabel.textContent =
    st.passARule === 'standard'
      ? '标准过 A（队友不能末游 · 3次不过退2）'
      : '简化过 A（打 A 抓头游即胜）';

  seatListEl.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const seat = st.seats[i];
    const teamText = i % 2 === 0 ? '红队' : '蓝队';
    const row = document.createElement('div');
    row.className = 'seat-item';
    if (seat) {
      const tag = i === 0
        ? '<span class="badge host">房主</span>'
        : seat.isAI
          ? '<span class="badge">AI 机器人</span>'
          : '<span class="badge">已入座</span>';
      row.innerHTML = `<span>${i + 1}号位 (${teamText}) · <strong>${escapeHtml(seat.name)}</strong></span>${tag}`;
    } else {
      row.innerHTML = `<span>${i + 1}号位 (${teamText}) · 空位</span><span class="badge empty">等待加入</span>`;
    }
    seatListEl.appendChild(row);
  }

  const isHost = mode === 'HOST';
  hostControls.classList.toggle('hidden', !isHost);
  guestWaitingMsg.classList.toggle('hidden', isHost);
  if (isHost) {
    btnStartGame.disabled = !st.seats.every((s) => s !== null);
  }
}

function getFinishMedal(seatIdx, finishOrder) {
  const pos = finishOrder.indexOf(seatIdx);
  if (pos === -1) return null;
  return ['头游', '二游', '三游', '末游'][pos] || null;
}

function renderSeatBox(side, seat, seatIdx, st, hasDeck) {
  const nameEl = $(`${side}-name`);
  const avatarEl = $(`${side}-avatar`);
  const medalEl = $(`${side}-medal`);
  const countEl = $(`${side}-count`);
  const turnEl = $(`${side}-turn`);
  const playedEl = $(`${side}-played`);
  const box = $(`seat-${side}`).querySelector('.player-box');

  if (!seat) {
    nameEl.textContent = '等待加入';
    countEl.textContent = '0';
    medalEl.classList.add('hidden');
    turnEl.classList.add('hidden');
    playedEl.innerHTML = '';
    box.classList.remove('active-turn');
    return;
  }

  nameEl.textContent = seat.name;
  avatarEl.textContent = seat.isAI ? '🤖' : '👤';
  countEl.textContent = seat.cardCount;

  if (hasDeck) {
    const deckEl = $(`${side}-deck`);
    deckEl.classList.toggle('low-cards', st.phase === 'PLAYING' && seat.cardCount > 0 && seat.cardCount <= 5);
  }

  const medal = getFinishMedal(seatIdx, st.finishOrder);
  if (medal) {
    medalEl.textContent = medal;
    medalEl.classList.remove('hidden');
  } else {
    medalEl.classList.add('hidden');
  }

  const isTurn = st.phase === 'PLAYING' && st.currentTurn === seatIdx;
  turnEl.classList.toggle('hidden', !isTurn);
  box.classList.toggle('active-turn', isTurn);

  renderPlayedZone(playedEl, seat.lastAction, st.levelRank);
}

function renderSelf(seat, seatIdx, st) {
  const nameEl = $('self-name');
  const countEl = $('self-count');
  const turnEl = $('self-turn');
  const medalEl = $('self-medal');
  const playedEl = $('self-played');
  const box = $('seat-bottom').querySelector('.player-box');

  if (seat) {
    nameEl.textContent = seat.name;
    countEl.textContent = seat.cardCount;
    renderPlayedZone(playedEl, seat.lastAction, st.levelRank);
  }

  const medal = getFinishMedal(seatIdx, st.finishOrder);
  if (medal) {
    medalEl.textContent = medal;
    medalEl.classList.remove('hidden');
  } else {
    medalEl.classList.add('hidden');
  }

  const isMyTurn = st.phase === 'PLAYING' && st.currentTurn === seatIdx;
  turnEl.classList.toggle('hidden', !isMyTurn);
  box.classList.toggle('active-turn', isMyTurn);

  if ((st.phase === 'TRIBUTE' || st.phase === 'RETURN_TRIBUTE') && st.tributePrompt) {
    tributeControls.classList.remove('hidden');
    tributeHint.textContent = st.tributePrompt.text;
    btnConfirmTribute.classList.toggle('hidden', !st.tributePrompt.needMe);
    btnConfirmTribute.textContent = st.tributePrompt.mode === 'TRIBUTE' ? '确认进贡' : '确认还贡';
  } else {
    tributeControls.classList.add('hidden');
  }

  if (st.phase === 'PLAYING' && isMyTurn) {
    playControls.classList.remove('hidden');
    const isLeading = !st.lastPlay || st.lastPlay.seat === seatIdx;
    btnPass.disabled = isLeading;
  } else {
    playControls.classList.add('hidden');
  }

  renderSelfHand(st);
  syncGroupButtonsState();
}

function updateLayoutButtonLabel() {
  btnToggleLayout.textContent = handLayout === 'column' ? '🗂 纵列理牌' : '🃏 双排展开';
}

function buildCustomGroupsZone(validGroups, levelRank, restrictIds) {
  const isMobile = window.innerWidth <= 720;
  const groupsZone = document.createElement('div');
  groupsZone.className = 'custom-groups-zone';

  validGroups.forEach((grpCards, gIdx) => {
    const colEl = document.createElement('div');
    colEl.className = 'custom-group-col';

    const stackY = isMobile
      ? grpCards.length >= 6 ? -52 : grpCards.length >= 4 ? -48 : -44
      : grpCards.length >= 6 ? -66 : grpCards.length >= 4 ? -61 : -56;
    colEl.style.setProperty('--group-stack-y', `${stackY}px`);

    const all = analyzeAllHands(grpCards, levelRank);
    const typeLabel = all.length > 0 ? (getHandLabel(all[0]) || '牌组') : '牌组';

    const headerBar = document.createElement('div');
    headerBar.className = 'group-header-bar';

    const typeBtn = document.createElement('button');
    typeBtn.type = 'button';
    typeBtn.className = 'group-type-btn';
    typeBtn.textContent = typeLabel;
    typeBtn.title = '点击整组选中 / 取消选中';
    typeBtn.addEventListener('click', () => {
      if (restrictIds) return;
      const allSelected = grpCards.every((c) => selectedCardIds.has(c.id));
      if (allSelected) {
        grpCards.forEach((c) => selectedCardIds.delete(c.id));
      } else {
        grpCards.forEach((c) => selectedCardIds.add(c.id));
      }
      sound.select();
      renderSelfHand(currentState);
      syncGroupButtonsState();
    });

    const ungroupBtn = document.createElement('button');
    ungroupBtn.type = 'button';
    ungroupBtn.className = 'group-ungroup-btn';
    ungroupBtn.textContent = '×';
    ungroupBtn.title = '解散此组';
    ungroupBtn.addEventListener('click', () => {
      customGroups.splice(gIdx, 1);
      sound.select();
      renderSelfHand(currentState);
      syncGroupButtonsState();
    });

    headerBar.appendChild(typeBtn);
    headerBar.appendChild(ungroupBtn);
    colEl.appendChild(headerBar);

    for (const card of grpCards) {
      colEl.appendChild(buildInteractiveCard(card, levelRank, restrictIds));
    }

    groupsZone.appendChild(colEl);
  });

  return groupsZone;
}

function renderSelfHand(st) {
  selfHandEl.innerHTML = '';
  const hand = st.myHand || [];
  if (hand.length === 0) return;

  const restrictIds = st.tributePrompt?.needMe ? new Set(st.tributePrompt.validIds) : null;

  selfHandEl.classList.toggle('layout-column', handLayout === 'column');
  selfHandEl.classList.toggle('layout-rows', handLayout === 'rows');

  const cardMap = new Map(hand.map((c) => [c.id, c]));
  const groupedIdSet = new Set();
  const validGroups = [];

  for (const grp of customGroups) {
    const cards = grp.map((id) => cardMap.get(id)).filter(Boolean);
    if (cards.length > 0) {
      cards.forEach((c) => groupedIdSet.add(c.id));
      validGroups.push(cards);
    }
  }

  const ungrouped = hand.filter((c) => !groupedIdSet.has(c.id));

  if (handLayout === 'column') {
    renderColumnLayout(ungrouped, validGroups, st.levelRank, restrictIds);
  } else {
    renderTwoRowLayout(ungrouped, validGroups, st.levelRank, restrictIds);
  }
}

function renderColumnLayout(ungroupedHand, validGroups, levelRank, restrictIds) {
  const groups = new Map();
  for (const c of ungroupedHand) {
    const p = getRankPower(c.naturalValue, levelRank);
    if (!groups.has(p)) groups.set(p, []);
    groups.get(p).push(c);
  }

  const sortedPowers = Array.from(groups.keys()).sort((a, b) => b - a);
  const wrap = document.createElement('div');
  wrap.className = 'columns-wrap';

  const vw = window.innerWidth;
  const totalCols = validGroups.length + sortedPowers.length;
  const isMobile = vw <= 720;
  const baseCardW = isMobile ? 44 : 58;
  const availW = Math.min(vw - 16, 1120);

  let gap = isMobile ? 3 : 5;
  if (totalCols > 1 && totalCols * (baseCardW + gap) > availW) {
    gap = Math.max(isMobile ? -12 : -8, Math.floor((availW - totalCols * baseCardW) / (totalCols - 1)));
  }
  wrap.style.setProperty('--col-gap', `${gap}px`);

  // 左侧先放用户手动理出来的牌组列
  if (validGroups.length > 0) {
    const groupsZone = buildCustomGroupsZone(validGroups, levelRank, restrictIds);
    wrap.appendChild(groupsZone);
    if (sortedPowers.length > 0) {
      const divider = document.createElement('div');
      divider.className = 'groups-divider';
      wrap.appendChild(divider);
    }
  }

  // 右侧放其余按点数自动纵列的牌
  for (const p of sortedPowers) {
    const colCards = groups.get(p);
    const colEl = document.createElement('div');
    colEl.className = 'rank-col';

    const stackY = isMobile
      ? colCards.length >= 6 ? -52 : colCards.length >= 4 ? -48 : -44
      : colCards.length >= 6 ? -66 : colCards.length >= 4 ? -61 : -56;
    colEl.style.setProperty('--col-stack-y', `${stackY}px`);

    if (p <= 15 && colCards.length >= 4) {
      const tag = document.createElement('span');
      tag.className = 'col-bomb-tag';
      tag.textContent = `${colCards.length}炸`;
      colEl.appendChild(tag);
    }

    for (const card of colCards) {
      const cardEl = buildInteractiveCard(card, levelRank, restrictIds);
      colEl.appendChild(cardEl);
    }
    wrap.appendChild(colEl);
  }

  selfHandEl.appendChild(wrap);
}

function renderTwoRowLayout(ungroupedHand, validGroups, levelRank, restrictIds) {
  const vw = window.innerWidth;
  const isMobile = vw <= 720;

  if (validGroups.length > 0) {
    const splitWrap = document.createElement('div');
    splitWrap.className = 'hand-board-split';
    splitWrap.appendChild(buildCustomGroupsZone(validGroups, levelRank, restrictIds));

    if (ungroupedHand.length > 0) {
      const divider = document.createElement('div');
      divider.className = 'groups-divider';
      splitWrap.appendChild(divider);

      const rightArea = document.createElement('div');
      rightArea.className = 'ungrouped-hand-area';
      const availRight = Math.max(200, vw - validGroups.length * (isMobile ? 52 : 68) - 36);
      appendTwoRowCards(rightArea, ungroupedHand, levelRank, restrictIds, availRight);
      splitWrap.appendChild(rightArea);
    }

    selfHandEl.appendChild(splitWrap);
    return;
  }

  appendTwoRowCards(selfHandEl, ungroupedHand, levelRank, restrictIds, vw);
}

function appendTwoRowCards(container, cards, levelRank, restrictIds, availWidth) {
  const vw = window.innerWidth;
  const useTwoRows = cards.length > 13 || (vw <= 720 && cards.length > 10);
  const rows = useTwoRows
    ? [cards.slice(0, Math.ceil(cards.length / 2)), cards.slice(Math.ceil(cards.length / 2))]
    : [cards];

  rows.forEach((rowCards, rowIdx) => {
    const rowEl = document.createElement('div');
    rowEl.className = `hand-row ${rowIdx === 1 ? 'row-bottom' : 'row-top'}`;
    const overlap = computeRowOverlap(rowCards.length, availWidth);
    rowEl.style.setProperty('--card-overlap', `${overlap}px`);

    for (const card of rowCards) {
      rowEl.appendChild(buildInteractiveCard(card, levelRank, restrictIds));
    }
    container.appendChild(rowEl);
  });
}

function computeRowOverlap(count, availWidth) {
  if (count <= 1) return 0;
  const isMobile = window.innerWidth <= 720;
  const cardW = isMobile ? 54 : 66;
  const maxStep = isMobile ? 30 : 38;
  const minStep = isMobile ? 18 : 22;
  const availW = Math.min(availWidth - 20, 960);
  const idealStep = (availW - cardW) / (count - 1);
  const step = Math.max(minStep, Math.min(maxStep, idealStep));
  return Math.round(step - cardW);
}

function buildInteractiveCard(card, levelRank, restrictIds) {
  const cardEl = createCardElement(card, false, levelRank);
  cardEl.dataset.cardId = String(card.id);
  const disabled = restrictIds && !restrictIds.has(card.id);

  if (disabled) {
    cardEl.classList.add('disabled-card');
    return cardEl;
  }

  if (selectedCardIds.has(card.id)) {
    cardEl.classList.add('selected');
  }

  const isSinglePickOnly = !!restrictIds;

  cardEl.addEventListener('mousedown', (e) => {
    e.preventDefault();
    if (isSinglePickOnly) {
      selectedCardIds = new Set([card.id]);
      sound.select();
      renderSelfHand(currentState);
      return;
    }
    isDraggingCards = true;
    dragSelectTargetState = !selectedCardIds.has(card.id);
    setCardSelected(card.id, cardEl, dragSelectTargetState);
  });

  cardEl.addEventListener('mouseenter', () => {
    if (isDraggingCards && !isSinglePickOnly) {
      setCardSelected(card.id, cardEl, dragSelectTargetState);
    }
  });

  cardEl.addEventListener('touchstart', (e) => {
    e.preventDefault();
    if (isSinglePickOnly) {
      selectedCardIds = new Set([card.id]);
      sound.select();
      renderSelfHand(currentState);
      return;
    }
    isDraggingCards = true;
    dragSelectTargetState = !selectedCardIds.has(card.id);
    lastTouchedCardId = card.id;
    setCardSelected(card.id, cardEl, dragSelectTargetState);
  }, { passive: false });

  return cardEl;
}

selfHandEl.addEventListener('touchmove', (e) => {
  if (!isDraggingCards || !e.touches[0]) return;
  if (currentState?.tributePrompt?.needMe) return;
  e.preventDefault();
  const touch = e.touches[0];
  const target = document.elementFromPoint(touch.clientX, touch.clientY)?.closest('.card');
  if (!target || !target.dataset.cardId || target.classList.contains('disabled-card')) return;
  const cardId = Number(target.dataset.cardId);
  if (cardId !== lastTouchedCardId) {
    lastTouchedCardId = cardId;
    setCardSelected(cardId, target, dragSelectTargetState);
  }
}, { passive: false });

window.addEventListener('mouseup', () => { isDraggingCards = false; });
window.addEventListener('touchend', () => {
  isDraggingCards = false;
  lastTouchedCardId = null;
});
window.addEventListener('resize', () => {
  if (currentState && currentState.phase !== 'LOBBY') {
    renderSelfHand(currentState);
  }
});

function setCardSelected(cardId, el, selected) {
  const had = selectedCardIds.has(cardId);
  if (selected && !had) {
    selectedCardIds.add(cardId);
    el.classList.add('selected');
    sound.select();
    syncGroupButtonsState();
  } else if (!selected && had) {
    selectedCardIds.delete(cardId);
    el.classList.remove('selected');
    sound.select();
    syncGroupButtonsState();
  }
}

function renderPlayedZone(container, lastAction, levelRank) {
  container.innerHTML = '';
  if (!lastAction) return;

  if ((lastAction.type === 'PLAY' || lastAction.type === 'TRIBUTE') && lastAction.cards?.length > 0) {
    const row = document.createElement('div');
    row.className = 'played-cards-row';
    for (const c of lastAction.cards) {
      row.appendChild(createCardElement(c, true, levelRank));
    }
    container.appendChild(row);

    if (lastAction.label && (lastAction.cards.length >= 3 || lastAction.type === 'TRIBUTE')) {
      const tag = document.createElement('div');
      tag.className = 'played-type-pill';
      tag.textContent = lastAction.label;
      container.appendChild(tag);
    }
  } else if (lastAction.label) {
    const pill = document.createElement('div');
    pill.className = `pass-label ${lastAction.type === 'TRIBUTE' ? 'tribute-tag' : ''}`;
    pill.textContent = lastAction.label;
    container.appendChild(pill);
  }
}

function createCardElement(card, isPlayed, levelRank) {
  const el = document.createElement('div');
  const cls = ['card'];
  const wild = isWildcard(card, levelRank);
  const lvl = isLevelCard(card, levelRank);

  if (isPlayed) cls.push('played');
  if (card.color === 'red') cls.push('red');
  if (card.color === 'joker-small') cls.push('joker-small');
  if (card.color === 'joker-big') cls.push('joker-big');
  if (wild) cls.push('wildcard');
  else if (lvl) cls.push('level-card');
  el.className = cls.join(' ');

  const isJoker = card.naturalValue >= 16;
  const badgeHtml = wild
    ? '<span class="card-wild-badge">配</span>'
    : lvl && !isPlayed
      ? '<span class="card-level-dot">级</span>'
      : '';

  el.innerHTML = `
    <div class="card-corner">
      <span class="card-rank">${card.label}</span>
      ${isJoker ? '' : `<span class="card-suit">${card.symbol}</span>`}
    </div>
    ${badgeHtml}
    <div class="card-center-suit">${card.symbol}</div>
  `;
  return el;
}

function renderGameOver(st) {
  const sum = st.roundSummary;
  const myTeam = mySeat % 2;
  const iWon = sum.winTeam === myTeam;
  const isMatchOver = st.phase === 'MATCH_OVER';

  gameoverOverlay.classList.remove('hidden');
  gameoverEmblem.textContent = isMatchOver ? (iWon ? '👑' : '🏁') : (iWon ? '🏆' : '💪');
  gameoverTitle.textContent = isMatchOver
    ? (iWon ? '恭喜过 A，赢得整场胜利！' : '对方过 A，本场落败')
    : (iWon ? `我方胜利 · ${sum.finishTitle}` : `对方胜利 · ${sum.finishTitle}`);

  const ourLv = formatLevelLabel(sum.teamLevels[myTeam]);
  const oppLv = formatLevelLabel(sum.teamLevels[1 - myTeam]);
  gameoverDetail.textContent = `${sum.statusNote}（当前级别：我方打 ${ourLv} · 对方打 ${oppLv}）`;

  const rankNames = ['头游', '二游', '三游', '末游'];
  gameoverRanks.innerHTML = '';
  sum.finishOrder.forEach((seatIdx, pos) => {
    const s = st.seats[seatIdx];
    const sideLabel = seatIdx % 2 === myTeam ? '我方' : '对方';
    const row = document.createElement('div');
    row.className = 'score-row';
    row.innerHTML = `
      <span><strong>${escapeHtml(s.name)}</strong>（${sideLabel}）</span>
      <span class="rank-pill">${rankNames[pos]}</span>
    `;
    gameoverRanks.appendChild(row);
  });

  btnNextRound.textContent = isMatchOver ? '重开新局（从2打起）' : '进入下一局';
  btnNextRound.classList.toggle('hidden', mode === 'GUEST');
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

// ==================== 用户操作事件 ====================
passASelector.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedPassARule = btn.dataset.rule;
    localStorage.setItem('gd_pass_a_rule', selectedPassARule);
    syncPassASelector();
  });
});

function syncPassASelector() {
  passASelector.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.rule === selectedPassARule);
  });
}

$('btn-create-room').addEventListener('click', async () => {
  const name = getNickname();
  lobbyStatus.textContent = '正在连接信令服务器并创建 4 人房间...';
  try {
    mode = 'HOST';
    const { roomCode } = await net.createRoom();
    engine.resetAll(selectedPassARule);
    engine.addPlayer({ name, peerId: null, isAI: false, seatIndex: 0 });
    mySeat = 0;
    enterTableUI(roomCode);
    showToast(`房间 ${roomCode} 已创建，点击顶部可复制邀请链接`);
  } catch (err) {
    mode = 'NONE';
    lobbyStatus.textContent = err?.message || '创建房间失败';
  }
});

$('btn-join-room').addEventListener('click', async () => {
  const code = inputRoomCode.value.trim().toUpperCase();
  if (!code) {
    showToast('请输入房间号');
    return;
  }
  const name = getNickname();
  lobbyStatus.textContent = `正在通过 WebRTC 连接房间 ${code}...`;
  try {
    mode = 'GUEST';
    await net.joinRoom(code, name);
  } catch (err) {
    mode = 'NONE';
    lobbyStatus.textContent = err?.message || '加入房间失败';
  }
});

$('btn-solo-ai').addEventListener('click', () => {
  const name = getNickname();
  mode = 'SOLO';
  engine.resetAll(selectedPassARule);
  engine.addPlayer({ name, isAI: false, seatIndex: 0 });
  engine.fillEmptySeatsWithAI();
  mySeat = 0;
  enterTableUI(null);
  engine.startNewMatch();
});

$('btn-fill-ai').addEventListener('click', () => {
  if (mode === 'HOST') engine.fillEmptySeatsWithAI();
});

btnStartGame.addEventListener('click', () => {
  if (mode === 'HOST') engine.startNewMatch();
});

$('btn-copy-invite').addEventListener('click', copyInviteLink);
btnRoomBadge.addEventListener('click', copyInviteLink);
btnLeave.addEventListener('click', leaveRoom);
$('btn-back-lobby').addEventListener('click', leaveRoom);

btnNextRound.addEventListener('click', () => {
  if (mode === 'HOST' || mode === 'SOLO') {
    selectedCardIds.clear();
    customGroups = [];
    if (currentState?.phase === 'MATCH_OVER') {
      engine.startNewMatch();
    } else {
      engine.startRound();
    }
  }
});

// 手动理牌与还原按钮
btnGroupCards.addEventListener('click', handleGroupSelectedCards);
btnUngroupAll.addEventListener('click', () => {
  customGroups = [];
  sound.select();
  renderAll();
  showToast('已还原默认手牌顺序');
});

btnConfirmTribute.addEventListener('click', () => {
  if (!currentState?.tributePrompt?.needMe) return;
  const ids = Array.from(selectedCardIds);
  if (ids.length !== 1) {
    showToast('请只选择 1 张合法的牌');
    return;
  }
  const cardId = ids[0];
  const isTribute = currentState.tributePrompt.mode === 'TRIBUTE';
  selectedCardIds.clear();

  if (mode === 'GUEST') {
    net.sendToHost({ type: isTribute ? 'TRIBUTE' : 'RETURN_TRIBUTE', cardId });
  } else {
    const res = isTribute
      ? engine.handleTribute(mySeat, cardId)
      : engine.handleReturnTribute(mySeat, cardId);
    if (!res.ok) showToast(res.reason);
  }
});

$('btn-play').addEventListener('click', () => {
  if (!currentState) return;
  const ids = Array.from(selectedCardIds);
  if (ids.length === 0) {
    showToast('请先选择要打出的牌');
    return;
  }
  const chosen = currentState.myHand.filter((c) => selectedCardIds.has(c.id));
  const isLeading = !currentState.lastPlay || currentState.lastPlay.seat === mySeat;
  const analysis = resolvePlay(
    chosen,
    isLeading ? null : currentState.lastPlay.analysis,
    currentState.levelRank
  );
  if (!analysis) {
    showToast(isLeading ? '所选牌不符合掼蛋牌型规则' : '所选牌压不过上家');
    return;
  }

  if (mode === 'GUEST') {
    net.sendToHost({ type: 'PLAY', cardIds: ids });
  } else {
    const res = engine.handlePlay(mySeat, ids);
    if (!res.ok) showToast(res.reason);
  }
});

btnPass.addEventListener('click', () => {
  selectedCardIds.clear();
  if (mode === 'GUEST') {
    net.sendToHost({ type: 'PASS' });
  } else {
    const res = engine.handlePass(mySeat);
    if (!res.ok) showToast(res.reason);
  }
});

$('btn-clear').addEventListener('click', () => {
  selectedCardIds.clear();
  if (currentState) {
    renderSelfHand(currentState);
    syncGroupButtonsState();
  }
});

$('btn-hint').addEventListener('click', () => {
  if (!currentState) return;
  if (hintList.length === 0) {
    const isLeading = !currentState.lastPlay || currentState.lastPlay.seat === mySeat;
    hintList = findHints(
      currentState.myHand,
      isLeading ? null : currentState.lastPlay.analysis,
      currentState.levelRank
    );
    hintCursor = 0;
  }
  if (hintList.length === 0) {
    showToast('没有能压过上家的牌，建议点击“不出”');
    return;
  }
  const pick = hintList[hintCursor % hintList.length];
  hintCursor += 1;
  selectedCardIds = new Set(pick.map((c) => c.id));
  sound.select();
  renderSelfHand(currentState);
  syncGroupButtonsState();
});

btnToggleLayout.addEventListener('click', () => {
  handLayout = handLayout === 'column' ? 'rows' : 'column';
  localStorage.setItem('gd_hand_layout', handLayout);
  updateLayoutButtonLabel();
  if (currentState) renderSelfHand(currentState);
  showToast(handLayout === 'column' ? '已切换：纵列理牌（炸弹一目了然）' : '已切换：双排横向展开');
});

$('btn-pick-sf').addEventListener('click', () => {
  if (!currentState || currentState.myHand.length < 5) return;
  if (sfList.length === 0) {
    sfList = findAllStraightFlushes(currentState.myHand, currentState.levelRank, true);
    sfCursor = 0;
  }
  if (sfList.length === 0) {
    showToast('当前手牌中暂无同花顺');
    return;
  }
  const pick = sfList[sfCursor % sfList.length];
  sfCursor += 1;
  selectedCardIds = new Set(pick.cards.map((c) => c.id));
  sound.select();
  renderSelfHand(currentState);
  syncGroupButtonsState();
  showToast(
    pick.wildsUsed > 0
      ? `已选中同花顺（含 ${pick.wildsUsed} 张逢人配）`
      : '已选中纯同花顺！'
  );
});

// 聊天面板呼出与事件
btnChatToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  if (chatPanel.classList.contains('hidden')) openChatPanel();
  else closeChatPanel();
});

btnChatClose.addEventListener('click', closeChatPanel);

chatTabs.querySelectorAll('.chat-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    activeChatTab = tab.dataset.tab;
    chatTabs.querySelectorAll('.chat-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.tab === activeChatTab);
    });
    renderChatPresets();
  });
});

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const val = chatInput.value.trim();
  if (!val) return;
  sendChatText(val);
  chatInput.value = '';
  closeChatPanel();
});

document.addEventListener('click', (e) => {
  if (!chatPanel.classList.contains('hidden')) {
    if (!chatPanel.contains(e.target) && !btnChatToggle.contains(e.target)) {
      closeChatPanel();
    }
  }
});

btnSound.addEventListener('click', () => {
  sound.enabled = !sound.enabled;
  btnSound.textContent = sound.enabled ? '🔊' : '🔇';
});

// ==================== TURN 配置弹窗 ====================
function syncTurnBadge() {
  const ok = hasTurnConfigured();
  const custom = loadCustomTurnConfig();
  if (custom?.forceRelay) {
    iceStatusBadge.textContent = 'ICE: 强制 TURN';
    iceStatusBadge.classList.add('relay');
  } else {
    iceStatusBadge.textContent = ok ? 'ICE: TURN 已配置' : 'ICE: STUN 默认';
    iceStatusBadge.classList.toggle('relay', ok);
  }
}

$('btn-turn-settings').addEventListener('click', () => {
  const saved = loadCustomTurnConfig();
  turnUrlsInput.value = saved?.urls ? saved.urls.join('\n') : '';
  turnUserInput.value = saved?.username || '';
  turnPassInput.value = saved?.credential || '';
  turnForceRelayInput.checked = !!saved?.forceRelay;
  turnModal.classList.remove('hidden');
});

$('btn-close-turn').addEventListener('click', () => turnModal.classList.add('hidden'));

$('btn-save-turn').addEventListener('click', () => {
  const urls = turnUrlsInput.value
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  saveCustomTurnConfig({
    urls,
    username: turnUserInput.value.trim(),
    credential: turnPassInput.value.trim(),
    forceRelay: turnForceRelayInput.checked,
  });
  syncTurnBadge();
  turnModal.classList.add('hidden');
  showToast('TURN 配置已保存（下次创建/加入房间时生效）');
});

$('btn-reset-turn').addEventListener('click', () => {
  clearCustomTurnConfig();
  turnUrlsInput.value = '';
  turnUserInput.value = '';
  turnPassInput.value = '';
  turnForceRelayInput.checked = false;
  syncTurnBadge();
  showToast('已恢复默认 Metered.ca TURN 配置');
});

// ==================== 初始化 ====================
(function init() {
  const savedName = localStorage.getItem('gd_nickname');
  if (savedName) inputNickname.value = savedName;

  syncPassASelector();
  updateLayoutButtonLabel();
  renderChatPresets();
  syncTurnBadge();

  const params = new URLSearchParams(window.location.search);
  const roomFromUrl = params.get('room');
  if (roomFromUrl) {
    inputRoomCode.value = roomFromUrl.toUpperCase();
    lobbyStatus.textContent = `已自动填入邀请房间号 ${roomFromUrl.toUpperCase()}，点击“加入房间”即可入座`;
  }
})();
