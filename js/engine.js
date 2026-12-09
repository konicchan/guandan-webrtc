/**
 * 四人掼蛋权威状态机（运行于房主端或单机模式）
 * 支持：
 * - 2v2 团队升级（2 -> A）、双下 +3 / 1-3 +2 / 1-4 +1
 * - 两种过 A 规则（standard: 队友不能末游且3打A不过退2；simple: 打A抓头游即胜）
 * - 完整进贡 / 还贡 / 抗贡流程（双下两张大王抗贡、单下两张大王抗贡、1-4免进贡）
 * - 接风机制（玩家走完其余人全不出，牌权交给对家）
 * - 掉线 AI 自动托管
 */

import {
  HAND_TYPES,
  createDoubleDeck,
  formatLevelLabel,
  getHandLabel,
  getRankPower,
  getValidReturnTributeCards,
  getValidTributeCards,
  resolvePlay,
  shuffle,
  sortCards,
} from './rules.js';
import { decideAiPlay, decideAiReturnTribute, decideAiTribute } from './ai.js';

export class GuandanEngine {
  constructor(onStateChange) {
    this.onStateChange = onStateChange;
    this.aiTimer = null;
    this.passARule = 'standard'; // 'standard' | 'simple'
    this.resetAll('standard');
  }

  resetAll(passARule = this.passARule) {
    this._clearAiTimer();
    this.passARule = passARule === 'simple' ? 'simple' : 'standard';
    this.phase = 'LOBBY'; // LOBBY | TRIBUTE | RETURN_TRIBUTE | PLAYING | ROUND_OVER | MATCH_OVER
    this.seats = [null, null, null, null]; // 0 & 2 = Team 0, 1 & 3 = Team 1
    this.roundNumber = 0;
    this.teamLevels = [2, 2]; // 2..14
    this.aAttempts = [0, 0]; // 标准过A模式下记录打A失败次数
    this.bankerTeam = 0;
    this.levelRank = 2;

    this.prevFinishOrder = null; // 上局名次 [1st, 2nd, 3rd, 4th]
    this.finishOrder = []; // 本局已走完的座位顺序
    this.playedCards = [];

    this.currentTurn = 0;
    this.lastPlay = null; // { seat, cards, analysis }
    this.passedSinceLastPlay = new Set();
    this.tributeState = null;
    this.roundSummary = null;
    this.bannerEvent = null;
  }

  _clearAiTimer() {
    if (this.aiTimer) {
      clearTimeout(this.aiTimer);
      this.aiTimer = null;
    }
  }

  addPlayer({ name, peerId = null, isAI = false, seatIndex = -1 }) {
    let idx = seatIndex;
    if (idx === -1) idx = this.seats.findIndex((s) => s === null);
    if (idx === -1 || this.seats[idx] !== null) return -1;

    this.seats[idx] = {
      index: idx,
      team: idx % 2,
      name: name || `牌友${idx + 1}`,
      isAI,
      peerId,
      hand: [],
      lastAction: null, // { type, label, cards }
    };
    this._emit({ type: 'SEAT_UPDATE' });
    return idx;
  }

  removePlayerByPeer(peerId) {
    const idx = this.seats.findIndex((s) => s && s.peerId === peerId);
    if (idx === -1) return -1;
    const removed = this.seats[idx];
    if (this.phase === 'LOBBY') {
      this.seats[idx] = null;
    } else {
      removed.isAI = true;
      removed.peerId = null;
      removed.name = `${removed.name}(托管)`;
      this._scheduleAiIfNeeded();
    }
    this._emit({ type: 'PLAYER_LEFT', name: removed.name });
    return idx;
  }

  fillEmptySeatsWithAI() {
    const botNames = ['AI·淮安王', 'AI·金陵客', 'AI·姑苏侠', 'AI·扬州仙'];
    for (let i = 0; i < 4; i++) {
      if (!this.seats[i]) {
        this.addPlayer({ name: botNames[i], isAI: true, seatIndex: i });
      }
    }
  }

  isFull() {
    return this.seats.every((s) => s !== null);
  }

  startNewMatch() {
    this.roundNumber = 0;
    this.teamLevels = [2, 2];
    this.aAttempts = [0, 0];
    this.bankerTeam = 0;
    this.prevFinishOrder = null;
    return this.startRound();
  }

  startRound() {
    if (!this.isFull()) return false;
    this._clearAiTimer();

    this.roundNumber += 1;
    this.levelRank = this.teamLevels[this.bankerTeam];
    const deck = shuffle(createDoubleDeck());

    for (let i = 0; i < 4; i++) {
      this.seats[i].hand = sortCards(deck.slice(i * 27, (i + 1) * 27), this.levelRank);
      this.seats[i].lastAction = null;
    }

    this.finishOrder = [];
    this.playedCards = [];
    this.lastPlay = null;
    this.passedSinceLastPlay = new Set();
    this.roundSummary = null;
    this.tributeState = null;
    this.bannerEvent = null;

    // 第一局直接随机先手开打；第二局起判定进贡/抗贡
    if (!this.prevFinishOrder) {
      this.phase = 'PLAYING';
      this.currentTurn = Math.floor(Math.random() * 4);
      this.bannerEvent = {
        text: `第 1 局 · 本局打 ${formatLevelLabel(this.levelRank)}`,
        ts: Date.now(),
      };
      this._emit({ type: 'ROUND_START' });
      this._scheduleAiIfNeeded();
      return true;
    }

    this._setupTributePhase();
    return true;
  }

  _setupTributePhase() {
    const [s1, s2, s3, s4] = this.prevFinishOrder;
    const isDoubleDown = s1 % 2 === s2 % 2;
    const isSingleDown = s1 % 2 === s3 % 2;

    // 1-4（末游是头游队友）：免进贡，头游先出
    if (!isDoubleDown && !isSingleDown) {
      this.phase = 'PLAYING';
      this.currentTurn = s1;
      this.bannerEvent = {
        text: `第 ${this.roundNumber} 局打 ${formatLevelLabel(this.levelRank)} · 免进贡`,
        ts: Date.now(),
      };
      this._emit({ type: 'ROUND_START' });
      this._scheduleAiIfNeeded();
      return;
    }

    const givers = isDoubleDown ? [s3, s4] : [s4];
    const receivers = isDoubleDown ? [s1, s2] : [s1];

    // 检查抗贡：大王 (naturalValue === 17) 总数 >= 2
    let bigJokerCount = 0;
    for (const g of givers) {
      bigJokerCount += this.seats[g].hand.filter((c) => c.naturalValue === 17).length;
    }
    if (bigJokerCount >= 2) {
      this.phase = 'PLAYING';
      this.currentTurn = s1;
      this.bannerEvent = {
        text: `🛡️ 双大王抗贡！由 ${this.seats[s1].name} 先出`,
        ts: Date.now(),
      };
      this._emit({ type: 'RESIST_TRIBUTE' });
      this._scheduleAiIfNeeded();
      return;
    }

    // 进入进贡阶段
    this.phase = 'TRIBUTE';
    this.tributeState = {
      isDoubleDown,
      givers,
      receivers,
      submittedTributes: {}, // giverSeat -> card
      pairs: [], // [{ giver, receiver, tributeCard }]
      submittedReturns: {}, // receiverSeat -> card
    };
    this.bannerEvent = {
      text: isDoubleDown
        ? `双下进贡！本局打 ${formatLevelLabel(this.levelRank)}`
        : `单下进贡！本局打 ${formatLevelLabel(this.levelRank)}`,
      ts: Date.now(),
    };
    this._emit({ type: 'TRIBUTE_START' });
    this._scheduleAiIfNeeded();
  }

  handleTribute(seatIndex, cardId) {
    if (this.phase !== 'TRIBUTE' || !this.tributeState) {
      return { ok: false, reason: '当前不是进贡阶段' };
    }
    const ts = this.tributeState;
    if (!ts.givers.includes(seatIndex) || ts.submittedTributes[seatIndex]) {
      return { ok: false, reason: '无需你进贡' };
    }

    const seat = this.seats[seatIndex];
    const validCards = getValidTributeCards(seat.hand, this.levelRank);
    const chosen = validCards.find((c) => c.id === cardId);
    if (!chosen) {
      return { ok: false, reason: '进贡必须选择除红桃级牌外的最大单牌' };
    }

    seat.hand = seat.hand.filter((c) => c.id !== cardId);
    ts.submittedTributes[seatIndex] = chosen;
    seat.lastAction = { type: 'TRIBUTE', label: '已进贡', cards: [chosen] };

    // 检查是否全部进贡者都已提交
    const allSubmitted = ts.givers.every((g) => !!ts.submittedTributes[g]);
    if (!allSubmitted) {
      this._emit({ type: 'TRIBUTE_STEP' });
      this._scheduleAiIfNeeded();
      return { ok: true };
    }

    // 分配进贡牌给赢家（双下时，较大进贡牌归头游，较小归二游）
    if (ts.isDoubleDown) {
      const [gA, gB] = ts.givers;
      const cA = ts.submittedTributes[gA];
      const cB = ts.submittedTributes[gB];
      const pA = getRankPower(cA.naturalValue, this.levelRank);
      const pB = getRankPower(cB.naturalValue, this.levelRank);

      if (pA >= pB) {
        ts.pairs = [
          { giver: gA, receiver: ts.receivers[0], tributeCard: cA },
          { giver: gB, receiver: ts.receivers[1], tributeCard: cB },
        ];
      } else {
        ts.pairs = [
          { giver: gB, receiver: ts.receivers[0], tributeCard: cB },
          { giver: gA, receiver: ts.receivers[1], tributeCard: cA },
        ];
      }
    } else {
      const g = ts.givers[0];
      ts.pairs = [{ giver: g, receiver: ts.receivers[0], tributeCard: ts.submittedTributes[g] }];
    }

    // 将进贡牌加入对应接收者手牌
    for (const pair of ts.pairs) {
      const rSeat = this.seats[pair.receiver];
      rSeat.hand = sortCards([...rSeat.hand, pair.tributeCard], this.levelRank);
    }

    this.phase = 'RETURN_TRIBUTE';
    this.bannerEvent = { text: '请赢家还贡（点数 ≤ 10 的牌）', ts: Date.now() };
    this._emit({ type: 'RETURN_TRIBUTE_START' });
    this._scheduleAiIfNeeded();
    return { ok: true };
  }

  handleReturnTribute(seatIndex, cardId) {
    if (this.phase !== 'RETURN_TRIBUTE' || !this.tributeState) {
      return { ok: false, reason: '当前不是还贡阶段' };
    }
    const ts = this.tributeState;
    const pair = ts.pairs.find((p) => p.receiver === seatIndex);
    if (!pair || ts.submittedReturns[seatIndex]) {
      return { ok: false, reason: '无需你还贡' };
    }

    const seat = this.seats[seatIndex];
    const validCards = getValidReturnTributeCards(seat.hand, this.levelRank);
    const chosen = validCards.find((c) => c.id === cardId);
    if (!chosen) {
      return { ok: false, reason: '还贡须选择点数 ≤ 10 且非逢人配的牌' };
    }

    seat.hand = seat.hand.filter((c) => c.id !== cardId);
    ts.submittedReturns[seatIndex] = chosen;
    seat.lastAction = { type: 'TRIBUTE', label: '已还贡', cards: [] };

    const giverSeat = this.seats[pair.giver];
    giverSeat.hand = sortCards([...giverSeat.hand, chosen], this.levelRank);

    const allReturned = ts.pairs.every((p) => !!ts.submittedReturns[p.receiver]);
    if (!allReturned) {
      this._emit({ type: 'RETURN_TRIBUTE_STEP' });
      this._scheduleAiIfNeeded();
      return { ok: true };
    }

    // 进贡/还贡全部完成：给出最大进贡牌的玩家（pairs[0].giver）先出牌
    const leadSeat = ts.pairs[0].giver;
    this.tributeState = null;
    for (const s of this.seats) s.lastAction = null;

    this.phase = 'PLAYING';
    this.currentTurn = leadSeat;
    this.bannerEvent = {
      text: `进还贡完成 · ${this.seats[leadSeat].name} 先出牌`,
      ts: Date.now(),
    };
    this._emit({ type: 'PLAY_START' });
    this._scheduleAiIfNeeded();
    return { ok: true };
  }

  _isSeatActive(seatIndex) {
    return this.seats[seatIndex] && this.seats[seatIndex].hand.length > 0;
  }

  _nextActiveSeat(fromSeat) {
    for (let step = 1; step <= 4; step++) {
      const cand = (fromSeat + step) % 4;
      if (this._isSeatActive(cand)) return cand;
    }
    return -1;
  }

  handlePlay(seatIndex, cardIds) {
    if (this.phase !== 'PLAYING' || seatIndex !== this.currentTurn) {
      return { ok: false, reason: '还没轮到你出牌' };
    }
    const seat = this.seats[seatIndex];
    const idSet = new Set(cardIds);
    const chosen = seat.hand.filter((c) => idSet.has(c.id));
    if (chosen.length !== cardIds.length || chosen.length === 0) {
      return { ok: false, reason: '所选牌无效' };
    }

    const isLeading = !this.lastPlay || this.lastPlay.seat === seatIndex;
    const analysis = resolvePlay(chosen, isLeading ? null : this.lastPlay.analysis, this.levelRank);
    if (!analysis) {
      return {
        ok: false,
        reason: isLeading ? '不符合掼蛋牌型规则（注意无三带一，顺子固定5张）' : '所选牌型不合法或压不过上家',
      };
    }

    this._clearAiTimer();

    seat.hand = seat.hand.filter((c) => !idSet.has(c.id));
    const sortedPlayed = sortCards(chosen, this.levelRank);
    this.playedCards.push(...sortedPlayed);

    const typeLabel = getHandLabel(analysis);
    seat.lastAction = {
      type: 'PLAY',
      label: typeLabel,
      cards: sortedPlayed,
    };

    // 炸弹 / 同花顺 / 天王炸特效
    this.bannerEvent = null;
    if (analysis.type === HAND_TYPES.FOUR_KINGS) {
      this.bannerEvent = { text: '👑 天王炸！', ts: Date.now() };
    } else if (analysis.type === HAND_TYPES.STRAIGHT_FLUSH) {
      this.bannerEvent = { text: '🌈 同花顺！', ts: Date.now() };
    } else if (analysis.type === HAND_TYPES.BOMB) {
      this.bannerEvent = { text: `💣 ${analysis.length}张炸弹！`, ts: Date.now() };
    }

    this.lastPlay = { seat: seatIndex, cards: sortedPlayed, analysis };
    this.passedSinceLastPlay = new Set();

    // 检查是否出完手牌
    if (seat.hand.length === 0) {
      this.finishOrder.push(seatIndex);
      const rankLabels = ['头游', '二游', '三游', '末游'];
      const myRankTitle = rankLabels[this.finishOrder.length - 1];
      if (!this.bannerEvent) {
        this.bannerEvent = { text: `🎉 ${seat.name} 拿下${myRankTitle}！`, ts: Date.now() };
      }

      if (this._checkRoundEnd()) {
        return { ok: true };
      }
    }

    const nextSeat = this._nextActiveSeat(seatIndex);
    this.currentTurn = nextSeat;
    if (this.seats[nextSeat]) this.seats[nextSeat].lastAction = null;

    this._emit({ type: 'PLAY', seatIndex, analysis });
    this._scheduleAiIfNeeded();
    return { ok: true };
  }

  handlePass(seatIndex) {
    if (this.phase !== 'PLAYING' || seatIndex !== this.currentTurn) {
      return { ok: false, reason: '还没轮到你' };
    }
    const isLeading = !this.lastPlay || this.lastPlay.seat === seatIndex;
    if (isLeading) {
      return { ok: false, reason: '当前由你首发，不能不出' };
    }

    this._clearAiTimer();
    this.seats[seatIndex].lastAction = { type: 'PASS', label: '不出', cards: [] };
    this.passedSinceLastPlay.add(seatIndex);
    this.bannerEvent = null;

    const ownerSeat = this.lastPlay.seat;
    const ownerActive = this._isSeatActive(ownerSeat);

    // 所有“除最后出牌者外的活跃玩家”都已经不出 -> 轮次结束！
    const otherActiveSeats = [0, 1, 2, 3].filter(
      (s) => s !== ownerSeat && this._isSeatActive(s)
    );
    const allOthersPassed = otherActiveSeats.every((s) => this.passedSinceLastPlay.has(s));

    if (allOthersPassed) {
      this.lastPlay = null;
      this.passedSinceLastPlay = new Set();
      for (const s of this.seats) s.lastAction = null;

      if (ownerActive) {
        this.currentTurn = ownerSeat;
        this._emit({ type: 'PASS', seatIndex });
      } else {
        // 接风！最后出牌者已出完，牌权自动交给其对家（队友）
        const teammate = (ownerSeat + 2) % 4;
        this.currentTurn = this._isSeatActive(teammate)
          ? teammate
          : this._nextActiveSeat(ownerSeat);
        this.bannerEvent = {
          text: `🌬️ ${this.seats[this.currentTurn].name} 接风出牌！`,
          ts: Date.now(),
        };
        this._emit({ type: 'JIEFENG', seatIndex: this.currentTurn });
      }
      this._scheduleAiIfNeeded();
      return { ok: true };
    }

    const nextSeat = this._nextActiveSeat(seatIndex);
    this.currentTurn = nextSeat;
    if (this.seats[nextSeat]) this.seats[nextSeat].lastAction = null;

    this._emit({ type: 'PASS', seatIndex });
    this._scheduleAiIfNeeded();
    return { ok: true };
  }

  _checkRoundEnd() {
    // 判定是否某队两人已全部走完，或已有 3 人走完
    const team0Done = this.finishOrder.filter((s) => s % 2 === 0).length === 2;
    const team1Done = this.finishOrder.filter((s) => s % 2 === 1).length === 2;

    if (!team0Done && !team1Done && this.finishOrder.length < 3) {
      return false;
    }

    // 补齐未出完的剩余玩家到名次列表末尾
    for (let i = 0; i < 4; i++) {
      if (!this.finishOrder.includes(i)) {
        this.finishOrder.push(i);
      }
    }

    this._finalizeRound();
    return true;
  }

  _finalizeRound() {
    this._clearAiTimer();
    const [s1, s2, s3, s4] = this.finishOrder;
    const winTeam = s1 % 2;
    const isDoubleDown = s2 % 2 === winTeam;
    const isSingleDown = s3 % 2 === winTeam;

    let upgrade = 1;
    let finishTitle = '一四游（升 1 级）';
    if (isDoubleDown) {
      upgrade = 3;
      finishTitle = '双下大胜（升 3 级）';
    } else if (isSingleDown) {
      upgrade = 2;
      finishTitle = '单下获胜（升 2 级）';
    }

    const prevBanker = this.bankerTeam;
    const wasPlayingA = this.levelRank === 14;
    let matchWinnerTeam = -1;
    let statusNote = '';

    if (wasPlayingA && prevBanker === winTeam) {
      // 本局打 A 的庄家队拿到了头游
      if (this.passARule === 'simple' || isDoubleDown || isSingleDown) {
        matchWinnerTeam = winTeam;
        statusNote = '成功过 A，赢得整场胜利！';
      } else {
        // 标准过 A 模式下，1-4（队友末游）不算过 A
        this.aAttempts[winTeam] += 1;
        if (this.aAttempts[winTeam] >= 3) {
          this.teamLevels[winTeam] = 2;
          this.aAttempts[winTeam] = 0;
          statusNote = '队友末游未过 A（已连续 3 次过 A 失败，退回打 2）';
        } else {
          statusNote = `队友末游未能过 A（第 ${this.aAttempts[winTeam]}/3 次打 A 未过）`;
        }
        this.bankerTeam = winTeam;
      }
    } else {
      // 若本局庄家打 A 但没拿到头游，标准模式下计一次过 A 失败
      if (wasPlayingA && prevBanker !== winTeam && this.passARule === 'standard') {
        this.aAttempts[prevBanker] += 1;
        if (this.aAttempts[prevBanker] >= 3) {
          this.teamLevels[prevBanker] = 2;
          this.aAttempts[prevBanker] = 0;
          statusNote = '原打 A 队伍连续 3 次未过 A，退回打 2！';
        }
      }

      // 获胜队升级（最高停在 A，下局打 A）
      const oldLevel = this.teamLevels[winTeam];
      const nextLevel = Math.min(14, oldLevel + upgrade);
      this.teamLevels[winTeam] = nextLevel;
      this.bankerTeam = winTeam;
      if (!statusNote) {
        statusNote =
          nextLevel === 14 && oldLevel === 14
            ? '夺回庄家，下局正式打 A！'
            : `下局由获胜方打 ${formatLevelLabel(nextLevel)}`;
      }
    }

    this.prevFinishOrder = [...this.finishOrder];
    this.phase = matchWinnerTeam !== -1 ? 'MATCH_OVER' : 'ROUND_OVER';

    this.roundSummary = {
      winTeam,
      matchWinnerTeam,
      finishOrder: [...this.finishOrder],
      finishTitle,
      statusNote,
      teamLevels: [...this.teamLevels],
      aAttempts: [...this.aAttempts],
      nextBankerTeam: this.bankerTeam,
    };

    this._emit({ type: 'ROUND_OVER', roundSummary: this.roundSummary });
  }

  _scheduleAiIfNeeded() {
    this._clearAiTimer();

    if (this.phase === 'TRIBUTE' && this.tributeState) {
      const pendingAiGiver = this.tributeState.givers.find(
        (g) => !this.tributeState.submittedTributes[g] && this.seats[g]?.isAI
      );
      if (pendingAiGiver !== undefined) {
        this.aiTimer = setTimeout(() => {
          const seat = this.seats[pendingAiGiver];
          const card = decideAiTribute(seat.hand, this.levelRank);
          if (card) this.handleTribute(pendingAiGiver, card.id);
        }, 750);
      }
      return;
    }

    if (this.phase === 'RETURN_TRIBUTE' && this.tributeState) {
      const pendingAiPair = this.tributeState.pairs.find(
        (p) => !this.tributeState.submittedReturns[p.receiver] && this.seats[p.receiver]?.isAI
      );
      if (pendingAiPair) {
        this.aiTimer = setTimeout(() => {
          const seat = this.seats[pendingAiPair.receiver];
          const card = decideAiReturnTribute(seat.hand, this.levelRank);
          if (card) this.handleReturnTribute(pendingAiPair.receiver, card.id);
        }, 750);
      }
      return;
    }

    if (this.phase === 'PLAYING') {
      const seat = this.seats[this.currentTurn];
      if (!seat || !seat.isAI) return;

      this.aiTimer = setTimeout(() => {
        const isLeading = !this.lastPlay || this.lastPlay.seat === seat.index;
        const chosen = decideAiPlay(seat.hand, {
          levelRank: this.levelRank,
          seatIndex: seat.index,
          lastPlay: isLeading ? null : this.lastPlay,
          seatCardCounts: this.seats.map((s) => (s ? s.hand.length : 0)),
          playedCards: this.playedCards,
          finishedSeats: this.finishOrder,
        });

        if (chosen && chosen.length > 0) {
          const res = this.handlePlay(seat.index, chosen.map((c) => c.id));
          if (!res.ok) {
            if (!isLeading) this.handlePass(seat.index);
            else if (seat.hand.length > 0) {
              this.handlePlay(seat.index, [seat.hand[seat.hand.length - 1].id]);
            }
          }
        } else {
          this.handlePass(seat.index);
        }
      }, 760);
    }
  }

  getStateForSeat(mySeatIndex) {
    let tributePrompt = null;
    if (this.phase === 'TRIBUTE' && this.tributeState) {
      const needMe =
        this.tributeState.givers.includes(mySeatIndex) &&
        !this.tributeState.submittedTributes[mySeatIndex];
      const validIds = needMe
        ? getValidTributeCards(this.seats[mySeatIndex].hand, this.levelRank).map((c) => c.id)
        : [];
      tributePrompt = {
        mode: 'TRIBUTE',
        needMe,
        validIds,
        text: needMe ? '进贡阶段：请选择除红桃级牌外的最大单牌' : '等待输家完成进贡...',
      };
    } else if (this.phase === 'RETURN_TRIBUTE' && this.tributeState) {
      const pair = this.tributeState.pairs.find((p) => p.receiver === mySeatIndex);
      const needMe = !!pair && !this.tributeState.submittedReturns[mySeatIndex];
      const validIds = needMe
        ? getValidReturnTributeCards(this.seats[mySeatIndex].hand, this.levelRank).map((c) => c.id)
        : [];
      const giverName = pair ? this.seats[pair.giver]?.name : '';
      tributePrompt = {
        mode: 'RETURN_TRIBUTE',
        needMe,
        validIds,
        text: needMe
          ? `还贡给 ${giverName}：请选择一张点数 ≤ 10 的牌`
          : '等待赢家完成还贡...',
      };
    }

    return {
      phase: this.phase,
      passARule: this.passARule,
      mySeat: mySeatIndex,
      roundNumber: this.roundNumber,
      teamLevels: [...this.teamLevels],
      aAttempts: [...this.aAttempts],
      bankerTeam: this.bankerTeam,
      levelRank: this.levelRank,
      currentTurn: this.currentTurn,
      finishOrder: [...this.finishOrder],
      lastPlay: this.lastPlay
        ? {
            seat: this.lastPlay.seat,
            cards: this.lastPlay.cards,
            analysis: this.lastPlay.analysis,
          }
        : null,
      tributePrompt,
      roundSummary: this.roundSummary,
      bannerEvent: this.bannerEvent,
      myHand: mySeatIndex >= 0 && this.seats[mySeatIndex] ? this.seats[mySeatIndex].hand : [],
      seats: this.seats.map((s) =>
        s
          ? {
              index: s.index,
              team: s.team,
              name: s.name,
              isAI: s.isAI,
              cardCount: s.hand.length,
              lastAction: s.lastAction,
            }
          : null
      ),
    };
  }

  _emit(eventInfo) {
    this.onStateChange?.(eventInfo);
  }
}
