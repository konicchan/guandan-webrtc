/**
 * 四人掼蛋智能 2v2 AI 策略引擎
 * 核心能力：
 * 1. 手牌结构与手数评估（强力保护同花顺、炸弹、逢人配、钢板、木板、顺子）
 * 2. 108张记牌器感知（估算场外剩余大牌，识别绝杀与通天控制牌）
 * 3. 2v2 团队配合（不压队友强牌、队友少牌主动喂牌、协助抢头游、配合接风）
 * 4. 智能进贡与还贡（还贡优先挑不破坏顺子/炸弹的闲散小牌）
 */

import {
  HAND_TYPES,
  PLATE_SEQS,
  STRAIGHT_SEQS,
  TUBE_SEQS,
  findAllStraightFlushes,
  getRankPower,
  getValidReturnTributeCards,
  getValidTributeCards,
  isWildcard,
  resolvePlay,
} from './rules.js';

function countByPower(cards, levelRank) {
  const cnt = new Int8Array(18);
  let wilds = 0;
  for (const c of cards) {
    if (isWildcard(c, levelRank)) wilds++;
    else cnt[getRankPower(c.naturalValue, levelRank)]++;
  }
  return { cnt, wilds };
}

function buildUnknownByPower(myHand, playedCards, levelRank) {
  const unknown = new Int8Array(18);
  for (let p = 2; p <= 15; p++) unknown[p] = 8;
  unknown[16] = 2;
  unknown[17] = 2;

  for (const c of myHand) {
    const p = getRankPower(c.naturalValue, levelRank);
    if (unknown[p] > 0) unknown[p]--;
  }
  for (const c of playedCards || []) {
    const p = getRankPower(c.naturalValue, levelRank);
    if (unknown[p] > 0) unknown[p]--;
  }
  return unknown;
}

function isTopSameType(analysis, unknown) {
  if (!analysis) return false;
  if (analysis.type === HAND_TYPES.FOUR_KINGS) return true;

  if (analysis.type === HAND_TYPES.SINGLE) {
    for (let p = analysis.mainValue + 1; p <= 17; p++) {
      if (unknown[p] > 0) return false;
    }
    return true;
  }
  if (analysis.type === HAND_TYPES.PAIR) {
    for (let p = analysis.mainValue + 1; p <= 17; p++) {
      if (unknown[p] >= 2) return false;
    }
    return true;
  }
  if (analysis.type === HAND_TYPES.TRIPLE || analysis.type === HAND_TYPES.TRIPLE_PAIR) {
    for (let p = analysis.mainValue + 1; p <= 15; p++) {
      if (unknown[p] >= 3) return false;
    }
    return true;
  }
  if (analysis.type === HAND_TYPES.BOMB) {
    if (unknown[16] >= 2 && unknown[17] >= 2) return false;
    for (let p = analysis.mainValue + 1; p <= 15; p++) {
      if (unknown[p] >= analysis.length) return false;
    }
    return true;
  }
  return false;
}

/**
 * 评估手牌结构代价（越低说明牌越整、手数越少、炸弹与逢人配保护得越好）
 */
export function evaluateHand(cards, levelRank) {
  if (!cards || cards.length === 0) {
    return { cost: -999, turns: 0, bombs: 0 };
  }

  // 先粗略检测纯同花顺（不拆走，仅记录保护加分）
  const pureSfs = findAllStraightFlushes(cards, levelRank, false);
  const { cnt, wilds } = countByPower(cards, levelRank);

  let turns = 0;
  let cost = 0;
  let bombs = 0;

  // 逢人配极高战略价值（可凑同花顺或高炸）
  cost -= wilds * 24;

  // 天王炸
  const hasFourKings = cnt[16] === 2 && cnt[17] === 2;
  if (hasFourKings) {
    bombs += 1;
    turns += 1;
    cost -= 42;
  }

  let triples = 0;
  let pairs = 0;
  let singles = 0;

  for (let p = 2; p <= 17; p++) {
    if (hasFourKings && (p === 16 || p === 17)) continue;
    const c = cnt[p];
    if (c === 0) continue;

    if (c >= 4 && p <= 15) {
      bombs += 1;
      turns += 1;
      cost -= 18 + (c - 4) * 11 + (p - 2) * 0.4;
    } else if (c === 3) {
      triples += 1;
      turns += 1;
      if (p === 15) cost -= 10;
      else if (p === 14) cost -= 4.5;
    } else if (c === 2) {
      pairs += 1;
      if (p === 17) cost -= 14;
      else if (p === 16) cost -= 10;
      else if (p === 15) cost -= 8;
      else if (p === 14) cost -= 3.5;
      else if (p <= 8) cost += (9 - p) * 0.45;
    } else if (c === 1) {
      singles += 1;
      turns += 1;
      if (p === 17) cost -= 9.5;
      else if (p === 16) cost -= 6.5;
      else if (p === 15) cost -= 5.0;
      else if (p === 14) cost -= 2.0;
      else if (p <= 9) cost += (10 - p) * 0.85;
    }
  }

  // 三张可吸收对子成为三带二
  const absorbedPairs = Math.min(triples, pairs);
  turns += pairs - absorbedPairs;

  // 自然点数顺子 / 木板 / 钢板紧凑度估算
  const natCnt = new Int8Array(15);
  for (const c of cards) {
    if (!isWildcard(c, levelRank) && c.naturalValue <= 14) {
      natCnt[c.naturalValue]++;
    }
  }

  // 估算可提取的不重叠顺子/木板/钢板减手数
  let seqBonus = 0;
  for (const seq of PLATE_SEQS) {
    if (seq.vals.every((v) => natCnt[v] === 3)) {
      seqBonus += 10;
      seq.vals.forEach((v) => { natCnt[v] -= 3; });
      turns = Math.max(1, turns - 1);
    }
  }
  for (const seq of TUBE_SEQS) {
    if (seq.vals.every((v) => natCnt[v] === 2)) {
      seqBonus += 12;
      seq.vals.forEach((v) => { natCnt[v] -= 2; });
      turns = Math.max(1, turns - 2);
    }
  }
  for (const seq of STRAIGHT_SEQS) {
    if (seq.vals.every((v) => natCnt[v] >= 1 && natCnt[v] <= 2)) {
      seqBonus += 11;
      seq.vals.forEach((v) => { natCnt[v] -= 1; });
      turns = Math.max(1, turns - 3);
    }
  }

  // 保护纯同花顺
  if (pureSfs.length > 0) {
    cost -= Math.min(2, pureSfs.length) * 24;
  }

  cost -= seqBonus;
  cost += turns * 13.5;

  return { cost, turns, bombs };
}

function generateAiCandidates(hand, lastAnalysis, levelRank) {
  const wilds = hand.filter((c) => isWildcard(c, levelRank));
  const normals = hand.filter((c) => !isWildcard(c, levelRank));

  const byPower = new Map();
  const byNat = new Map();
  for (const c of normals) {
    const p = getRankPower(c.naturalValue, levelRank);
    if (!byPower.has(p)) byPower.set(p, []);
    byPower.get(p).push(c);

    if (c.naturalValue <= 14) {
      if (!byNat.has(c.naturalValue)) byNat.set(c.naturalValue, []);
      byNat.get(c.naturalValue).push(c);
    }
  }
  const powers = Array.from(byPower.keys()).sort((a, b) => a - b);

  const candidates = [];
  const seen = new Set();

  const add = (cards) => {
    if (!cards || cards.length === 0) return;
    const analysis = resolvePlay(cards, lastAnalysis, levelRank);
    if (!analysis) return;
    const key = cards.map((c) => c.id).sort((a, b) => a - b).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ cards, analysis });
  };

  // 一手清场检查
  if (hand.length <= 10) add([...hand]);

  const pickLowPair = (excludeP) => {
    // 优先选小对子，不拆炸弹和三张
    const p =
      powers.find((k) => k !== excludeP && byPower.get(k).length === 2 && k <= 13) ??
      powers.find((k) => k !== excludeP && byPower.get(k).length === 2) ??
      powers.find((k) => k !== excludeP && byPower.get(k).length === 3 && k <= 11);
    return p !== undefined ? byPower.get(p).slice(0, 2) : null;
  };

  if (!lastAnalysis) {
    // ==================== 首发候选 ====================
    // 1. 单张
    for (const p of powers) add([byPower.get(p)[0]]);
    if (wilds.length > 0 && hand.length <= 3) add([wilds[0]]);

    // 2. 对子
    for (const p of powers) {
      if (byPower.get(p).length >= 2) add(byPower.get(p).slice(0, 2));
    }

    // 3. 三张 / 三带二
    for (const p of powers) {
      if (p <= 15 && byPower.get(p).length >= 3) {
        const tri = byPower.get(p).slice(0, 3);
        add(tri);
        const pair = pickLowPair(p);
        if (pair) add([...tri, ...pair]);
      }
    }

    // 4. 顺子
    for (const seq of STRAIGHT_SEQS) {
      const present = [];
      let miss = 0;
      for (const v of seq.vals) {
        if (byNat.has(v)) present.push(byNat.get(v)[0]);
        else miss++;
      }
      if (miss === 0) add(present);
      else if (miss === 1 && wilds.length >= 1 && hand.length <= 12) {
        add([...present, wilds[0]]);
      }
    }

    // 5. 木板（三连对）
    for (const seq of TUBE_SEQS) {
      const present = [];
      let miss = 0;
      for (const v of seq.vals) {
        const arr = byNat.get(v) || [];
        const take = Math.min(2, arr.length);
        present.push(...arr.slice(0, take));
        miss += 2 - take;
      }
      if (miss === 0) add(present);
      else if (miss === 1 && wilds.length >= 1 && hand.length <= 12) {
        add([...present, wilds[0]]);
      }
    }

    // 6. 钢板（二连三）
    for (const seq of PLATE_SEQS) {
      const present = [];
      let miss = 0;
      for (const v of seq.vals) {
        const arr = byNat.get(v) || [];
        const take = Math.min(3, arr.length);
        present.push(...arr.slice(0, take));
        miss += 3 - take;
      }
      if (miss === 0) add(present);
      else if (miss === 1 && wilds.length >= 1 && hand.length <= 12) {
        add([...present, wilds[0]]);
      }
    }

    // 7. 炸弹 / 同花顺 / 天王炸（残局或作为备选）
    for (const p of powers) {
      if (p <= 15 && byPower.get(p).length >= 4) add([...byPower.get(p)]);
    }
    for (const sf of findAllStraightFlushes(hand, levelRank, true)) {
      add(sf.cards);
    }
    if ((byPower.get(16)?.length || 0) === 2 && (byPower.get(17)?.length || 0) === 2) {
      add([...byPower.get(16), ...byPower.get(17)]);
    }
    return candidates;
  }

  // ==================== 跟牌候选 ====================
  if (lastAnalysis.type === HAND_TYPES.FOUR_KINGS) return [];

  const { type, mainValue, bombPower } = lastAnalysis;
  if (bombPower === 0) {
    if (type === HAND_TYPES.SINGLE) {
      for (const p of powers) {
        if (p > mainValue) add([byPower.get(p)[0]]);
      }
      if (15 > mainValue && wilds.length > 0 && hand.length <= 5) add([wilds[0]]);
    } else if (type === HAND_TYPES.PAIR) {
      for (const p of powers) {
        if (p > mainValue && byPower.get(p).length >= 2) add(byPower.get(p).slice(0, 2));
      }
      if (wilds.length >= 1 && hand.length <= 10) {
        for (const p of powers) {
          if (p <= 15 && p > mainValue && byPower.get(p).length === 1) {
            add([byPower.get(p)[0], wilds[0]]);
          }
        }
      }
    } else if (type === HAND_TYPES.TRIPLE) {
      for (const p of powers) {
        if (p <= 15 && p > mainValue) {
          const arr = byPower.get(p);
          if (arr.length >= 3) add(arr.slice(0, 3));
          else if (arr.length + wilds.length >= 3 && hand.length <= 10) {
            add([...arr, ...wilds.slice(0, 3 - arr.length)]);
          }
        }
      }
    } else if (type === HAND_TYPES.TRIPLE_PAIR) {
      for (const p of powers) {
        if (p <= 15 && p > mainValue && byPower.get(p).length >= 3) {
          const pair = pickLowPair(p);
          if (pair) add([...byPower.get(p).slice(0, 3), ...pair]);
        }
      }
    } else if (type === HAND_TYPES.STRAIGHT) {
      for (const seq of STRAIGHT_SEQS) {
        if (seq.high <= mainValue) continue;
        const present = [];
        let miss = 0;
        for (const v of seq.vals) {
          if (byNat.has(v)) present.push(byNat.get(v)[0]);
          else miss++;
        }
        if (miss === 0) add(present);
        else if (miss === 1 && wilds.length >= 1 && hand.length <= 12) {
          add([...present, wilds[0]]);
        }
      }
    } else if (type === HAND_TYPES.TUBE) {
      for (const seq of TUBE_SEQS) {
        if (seq.high <= mainValue) continue;
        const present = [];
        let miss = 0;
        for (const v of seq.vals) {
          const arr = byNat.get(v) || [];
          const take = Math.min(2, arr.length);
          present.push(...arr.slice(0, take));
          miss += 2 - take;
        }
        if (miss === 0) add(present);
        else if (miss === 1 && wilds.length >= 1 && hand.length <= 12) {
          add([...present, wilds[0]]);
        }
      }
    } else if (type === HAND_TYPES.PLATE) {
      for (const seq of PLATE_SEQS) {
        if (seq.high <= mainValue) continue;
        const present = [];
        let miss = 0;
        for (const v of seq.vals) {
          const arr = byNat.get(v) || [];
          const take = Math.min(3, arr.length);
          present.push(...arr.slice(0, take));
          miss += 3 - take;
        }
        if (miss === 0) add(present);
        else if (miss === 1 && wilds.length >= 1 && hand.length <= 12) {
          add([...present, wilds[0]]);
        }
      }
    }
  }

  // 炸弹 / 同花顺 / 天王炸压制
  for (const p of powers) {
    if (p > 15) continue;
    const arr = byPower.get(p);
    if (arr.length >= 4) add([...arr]);
    for (let useW = 1; useW <= wilds.length; useW++) {
      if (arr.length + useW >= 4) {
        add([...arr, ...wilds.slice(0, useW)]);
      }
    }
  }
  for (const sf of findAllStraightFlushes(hand, levelRank, true)) {
    add(sf.cards);
  }
  if ((byPower.get(16)?.length || 0) === 2 && (byPower.get(17)?.length || 0) === 2) {
    add([...byPower.get(16), ...byPower.get(17)]);
  }

  return candidates;
}

/**
 * 2v2 掼蛋核心出牌决策
 */
export function decideAiPlay(hand, ctx) {
  const { levelRank, lastPlay, seatIndex, seatCardCounts, playedCards, finishedSeats } = ctx;
  const lastAnalysis = lastPlay ? lastPlay.analysis : null;

  const candidates = generateAiCandidates(hand, lastAnalysis, levelRank);
  if (candidates.length === 0) return null;

  // 一手直接走完立刻出！
  const instantWin = candidates.find((c) => c.cards.length === hand.length);
  if (instantWin) return instantWin.cards;

  const myTeam = seatIndex % 2;
  const teammateSeat = (seatIndex + 2) % 4;
  const oppSeats = [(seatIndex + 1) % 4, (seatIndex + 3) % 4];
  const teammateFinished = finishedSeats.includes(teammateSeat);
  const teammateCards = teammateFinished ? 0 : (seatCardCounts[teammateSeat] ?? 27);

  const activeOppCounts = oppSeats
    .filter((s) => !finishedSeats.includes(s))
    .map((s) => seatCardCounts[s] ?? 27);
  const minOppCards = activeOppCounts.length > 0 ? Math.min(...activeOppCounts) : 27;
  const oppHasOne = activeOppCounts.includes(1);
  const oppHasTwo = activeOppCounts.includes(2);
  const urgentDefense = minOppCards <= 3;
  const highPressure = minOppCards <= 6;

  const isTeammateLast = !!lastPlay && lastPlay.seat === teammateSeat;
  const unknown = buildUnknownByPower(hand, playedCards, levelRank);
  const beforeEval = evaluateHand(hand, levelRank);

  let bestMove = null;
  let bestScore = -Infinity;

  for (const cand of candidates) {
    const { cards, analysis } = cand;
    const usedIds = new Set(cards.map((c) => c.id));
    const remaining = hand.filter((c) => !usedIds.has(c.id));
    const afterEval = evaluateHand(remaining, levelRank);
    const remDirect = resolvePlay(remaining, null, levelRank);
    const isBomb = analysis.bombPower > 0;
    const wildsUsed = cards.filter((c) => isWildcard(c, levelRank)).length;
    const topNow = isTopSameType(analysis, unknown);

    // 2 手绝杀检测：本手通天大牌/炸弹 + 剩余一手合法清场
    if (remDirect && (topNow || isBomb)) {
      const killerScore = 5000 + analysis.bombPower * 60 + cards.length * 10;
      if (killerScore > bestScore) {
        bestScore = killerScore;
        bestMove = cards;
      }
      continue;
    }

    // 结构收益（避免拆散炸弹、同花顺、顺子、钢板、木板）
    let score = (beforeEval.cost - afterEval.cost) * 1.9;

    // 逢人配保护：非同花顺、非高炸(>=5张)且非残局时，尽量别随便把逢人配拆出去
    if (wildsUsed > 0 && afterEval.turns > 2) {
      if (analysis.type !== HAND_TYPES.STRAIGHT_FLUSH && analysis.bombPower < 2) {
        score -= wildsUsed * 28;
      }
    }

    if (!lastAnalysis) {
      // ==================== 首发策略 ====================
      score += cards.length * 1.5;
      score -= (analysis.mainValue - 7) * 1.0;

      // 优先清组合牌（木板/钢板/顺子/三带二）
      if (
        analysis.type === HAND_TYPES.STRAIGHT ||
        analysis.type === HAND_TYPES.TUBE ||
        analysis.type === HAND_TYPES.PLATE
      ) {
        score += 10;
      } else if (analysis.type === HAND_TYPES.TRIPLE_PAIR) {
        score += 6.5;
      }

      // 首发不随意丢炸弹/同花顺
      if (isBomb && afterEval.turns > 2) {
        score -= 48 + analysis.bombPower * 6;
      }

      // 队友快走完（未结束且余 1~2 张），精准喂牌！
      if (!teammateFinished && teammateCards === 1 && analysis.type === HAND_TYPES.SINGLE) {
        score += 48 - analysis.mainValue * 2.2;
      } else if (!teammateFinished && teammateCards === 2 && analysis.type === HAND_TYPES.PAIR) {
        score += 40 - analysis.mainValue * 1.8;
      }

      // 防对手报单：避开单张，实在只能出单张则顶大
      if (oppHasOne && !(teammateCards === 1 && !teammateFinished)) {
        if (analysis.type === HAND_TYPES.SINGLE) {
          score -= 36;
          score += analysis.mainValue * 3.2;
        } else {
          score += 14;
        }
      }
      if (oppHasTwo && !(teammateCards === 2 && !teammateFinished)) {
        if (analysis.type === HAND_TYPES.PAIR && analysis.mainValue < 12) {
          score -= 18;
        }
      }

      if (remDirect) score += 30;
    } else {
      // ==================== 跟牌 / 管牌策略 ====================
      if (isTeammateLast) {
        // 队友刚出牌：如果队友已走完（接风局！），直接放行让队友牌权过渡给自己/顺走；
        // 或者队友快跑完、或队友打的是中大牌/炸弹，绝不压队友！
        if (teammateFinished || teammateCards <= 4 || lastAnalysis.bombPower > 0) {
          continue;
        }
        const strongTeammatePlay =
          (lastAnalysis.type === HAND_TYPES.SINGLE && lastAnalysis.mainValue >= 13) ||
          (lastAnalysis.type === HAND_TYPES.PAIR && lastAnalysis.mainValue >= 12) ||
          (lastAnalysis.type !== HAND_TYPES.SINGLE &&
            lastAnalysis.type !== HAND_TYPES.PAIR &&
            lastAnalysis.mainValue >= 10);
        if (strongTeammatePlay) continue;

        // 队友出的小牌，除非我自己马上要走（手数 <= 2），否则尽量让队友继续走
        if (afterEval.turns > 2) {
          score -= 32;
        }
        if (isBomb) score -= 90; // 绝不炸队友
      } else {
        // 对手出的牌
        score -= (analysis.mainValue - lastAnalysis.mainValue) * 0.9;
        if (remDirect) score += 34;
        if (topNow && afterEval.turns <= 2) score += 20;

        // 队友已经拿了头游，我们拼命压制对手抢二游双下！
        if (teammateFinished) {
          score += 14;
        }

        // 炸弹使用时机控制
        if (isBomb) {
          if (afterEval.turns <= 2) {
            score += 26 - analysis.bombPower * 2;
          } else if (urgentDefense) {
            score += 24 - analysis.bombPower * 2.5;
          } else if (highPressure && lastAnalysis.bombPower > 0) {
            score += 8 - analysis.bombPower * 2;
          } else if (highPressure && lastPlay.cards.length >= 5) {
            score -= 6 + analysis.bombPower * 2;
          } else {
            // 前中期对手牌多，憋住炸弹与同花顺
            score -= 36 + analysis.bombPower * 5;
          }
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestMove = cards;
    }
  }

  if (!lastAnalysis) return bestMove || candidates[0].cards;
  if (!bestMove) return null;

  let passThreshold;
  if (isTeammateLast) {
    passThreshold = 18;
  } else if (urgentDefense) {
    passThreshold = -95;
  } else if (highPressure || teammateFinished) {
    passThreshold = -30;
  } else {
    passThreshold = -10;
  }

  return bestScore >= passThreshold ? bestMove : null;
}

/**
 * AI 自动选择进贡牌（取合法最大单张）
 */
export function decideAiTribute(hand, levelRank) {
  const valid = getValidTributeCards(hand, levelRank);
  return valid[0] || hand[0];
}

/**
 * AI 自动选择还贡牌（在 <= 10 的合法牌中，挑出最不破坏炸弹/三张/顺子的散小牌）
 */
export function decideAiReturnTribute(hand, levelRank) {
  const valid = getValidReturnTributeCards(hand, levelRank);
  if (valid.length <= 1) return valid[0] || hand[hand.length - 1];

  let bestCard = valid[0];
  let bestCost = Infinity;

  for (const c of valid) {
    const rest = hand.filter((x) => x.id !== c.id);
    const ev = evaluateHand(rest, levelRank);
    // 同代价下优先还点数更小的牌
    const score = ev.cost + c.naturalValue * 0.35;
    if (score < bestCost) {
      bestCost = score;
      bestCard = c;
    }
  }
  return bestCard;
}
