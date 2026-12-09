/**
 * 标准四人掼蛋核心规则引擎
 * - 两副牌 108 张，每人 27 张
 * - 动态级牌（2 -> A），红桃级牌为逢人配（百搭，不能替代大小王）
 * - 完整牌型：单张、对子、三张、三带二、顺子(5)、木板/三连对(6)、钢板/二连三(6)
 * - 炸弹体系：四炸 < 五炸 < 同花顺 < 六炸 < 七炸 < 八炸 < 九炸 < 十炸 < 天王炸(四王)
 */

export const SUITS = [
  { key: 'S', symbol: '♠', color: 'black' },
  { key: 'H', symbol: '♥', color: 'red' },
  { key: 'C', symbol: '♣', color: 'black' },
  { key: 'D', symbol: '♦', color: 'red' },
];

export const NATURAL_RANKS = [
  { label: '2', value: 2 },
  { label: '3', value: 3 },
  { label: '4', value: 4 },
  { label: '5', value: 5 },
  { label: '6', value: 6 },
  { label: '7', value: 7 },
  { label: '8', value: 8 },
  { label: '9', value: 9 },
  { label: '10', value: 10 },
  { label: 'J', value: 11 },
  { label: 'Q', value: 12 },
  { label: 'K', value: 13 },
  { label: 'A', value: 14 },
];

export const HAND_TYPES = {
  SINGLE: 'SINGLE',
  PAIR: 'PAIR',
  TRIPLE: 'TRIPLE',
  TRIPLE_PAIR: 'TRIPLE_PAIR',
  STRAIGHT: 'STRAIGHT',
  TUBE: 'TUBE',
  PLATE: 'PLATE',
  BOMB: 'BOMB',
  STRAIGHT_FLUSH: 'STRAIGHT_FLUSH',
  FOUR_KINGS: 'FOUR_KINGS',
};

export function formatLevelLabel(levelRank) {
  const found = NATURAL_RANKS.find((r) => r.value === levelRank);
  return found ? found.label : String(levelRank);
}

export function isWildcard(card, levelRank) {
  return card.suit === 'H' && card.naturalValue === levelRank;
}

export function isLevelCard(card, levelRank) {
  return card.naturalValue === levelRank;
}

/**
 * 获取单张点数权值（用于单/对/三/三带二/炸弹/排序/进贡）
 * 大王(17) > 小王(16) > 级牌(15) > A(14) > K(13) ... > 2(2)
 */
export function getRankPower(naturalValue, levelRank) {
  if (naturalValue === 17) return 17;
  if (naturalValue === 16) return 16;
  if (naturalValue === levelRank) return 15;
  return naturalValue;
}

export function createDoubleDeck() {
  const deck = [];
  let id = 1;
  for (let copy = 0; copy < 2; copy++) {
    for (const r of NATURAL_RANKS) {
      for (const s of SUITS) {
        deck.push({
          id: id++,
          suit: s.key,
          symbol: s.symbol,
          color: s.color,
          label: r.label,
          naturalValue: r.value,
        });
      }
    }
    deck.push({ id: id++, suit: 'J1', symbol: '🃏', color: 'joker-small', label: '小王', naturalValue: 16 });
    deck.push({ id: id++, suit: 'J2', symbol: '👑', color: 'joker-big', label: '大王', naturalValue: 17 });
  }
  return deck;
}

export function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function sortCards(cards, levelRank) {
  const suitOrder = { J2: 5, J1: 4, H: 3, S: 2, C: 1, D: 0 };
  return [...cards].sort((a, b) => {
    // 红桃逢人配永远排在级牌最前面
    const wa = isWildcard(a, levelRank) ? 1 : 0;
    const wb = isWildcard(b, levelRank) ? 1 : 0;
    const pa = getRankPower(a.naturalValue, levelRank);
    const pb = getRankPower(b.naturalValue, levelRank);
    if (pb !== pa) return pb - pa;
    if (wb !== wa) return wb - wa;
    const sa = suitOrder[a.suit] ?? 0;
    const sb = suitOrder[b.suit] ?? 0;
    if (sb !== sa) return sb - sa;
    return a.id - b.id;
  });
}

// 合法连续序列定义（顺子5张、木板3连对、钢板2连三）
export const STRAIGHT_SEQS = [
  { vals: [14, 2, 3, 4, 5], high: 5 },
  { vals: [2, 3, 4, 5, 6], high: 6 },
  { vals: [3, 4, 5, 6, 7], high: 7 },
  { vals: [4, 5, 6, 7, 8], high: 8 },
  { vals: [5, 6, 7, 8, 9], high: 9 },
  { vals: [6, 7, 8, 9, 10], high: 10 },
  { vals: [7, 8, 9, 10, 11], high: 11 },
  { vals: [8, 9, 10, 11, 12], high: 12 },
  { vals: [9, 10, 11, 12, 13], high: 13 },
  { vals: [10, 11, 12, 13, 14], high: 14 },
];

export const TUBE_SEQS = [
  { vals: [14, 2, 3], high: 3 },
  { vals: [2, 3, 4], high: 4 },
  { vals: [3, 4, 5], high: 5 },
  { vals: [4, 5, 6], high: 6 },
  { vals: [5, 6, 7], high: 7 },
  { vals: [6, 7, 8], high: 8 },
  { vals: [7, 8, 9], high: 9 },
  { vals: [8, 9, 10], high: 10 },
  { vals: [9, 10, 11], high: 11 },
  { vals: [10, 11, 12], high: 12 },
  { vals: [11, 12, 13], high: 13 },
  { vals: [12, 13, 14], high: 14 },
];

export const PLATE_SEQS = [
  { vals: [14, 2], high: 2 },
  { vals: [2, 3], high: 3 },
  { vals: [3, 4], high: 4 },
  { vals: [4, 5], high: 5 },
  { vals: [5, 6], high: 6 },
  { vals: [6, 7], high: 7 },
  { vals: [7, 8], high: 8 },
  { vals: [8, 9], high: 9 },
  { vals: [9, 10], high: 10 },
  { vals: [10, 11], high: 11 },
  { vals: [11, 12], high: 12 },
  { vals: [12, 13], high: 13 },
  { vals: [13, 14], high: 14 },
];

export function getHandLabel(analysis) {
  if (!analysis) return '';
  switch (analysis.type) {
    case HAND_TYPES.SINGLE: return '单张';
    case HAND_TYPES.PAIR: return '对子';
    case HAND_TYPES.TRIPLE: return '三张';
    case HAND_TYPES.TRIPLE_PAIR: return '三带二';
    case HAND_TYPES.STRAIGHT: return '顺子';
    case HAND_TYPES.TUBE: return '木板';
    case HAND_TYPES.PLATE: return '钢板';
    case HAND_TYPES.STRAIGHT_FLUSH: return '同花顺';
    case HAND_TYPES.FOUR_KINGS: return '天王炸';
    case HAND_TYPES.BOMB: return `${analysis.length}炸`;
    default: return '';
  }
}

function bombPowerForCount(count) {
  // 4炸=1, 5炸=2, (同花顺=3), 6炸=4, 7炸=5, 8炸=6, 9炸=7, 10炸=8
  if (count === 4) return 1;
  if (count === 5) return 2;
  if (count >= 6) return count - 2;
  return 0;
}

/**
 * 枚举这组牌（含 0~2 张逢人配）所有合法的牌型解释
 * 返回按强度从高到低排列的分析数组
 */
export function analyzeAllHands(cards, levelRank) {
  if (!cards || cards.length === 0) return [];
  const n = cards.length;
  const wilds = cards.filter((c) => isWildcard(c, levelRank));
  const normals = cards.filter((c) => !isWildcard(c, levelRank));
  const w = wilds.length;
  const hasJoker = normals.some((c) => c.naturalValue >= 16);

  const normCounts = new Map();
  for (const c of normals) {
    normCounts.set(c.naturalValue, (normCounts.get(c.naturalValue) || 0) + 1);
  }
  const uniqueNormVals = Array.from(normCounts.keys());

  const results = [];

  // 1. 单张
  if (n === 1) {
    results.push({
      type: HAND_TYPES.SINGLE,
      mainValue: getRankPower(cards[0].naturalValue, levelRank),
      bombPower: 0,
      length: 1,
    });
    return results;
  }

  // 2. 对子
  if (n === 2) {
    if (w === 0) {
      if (uniqueNormVals.length === 1) {
        results.push({
          type: HAND_TYPES.PAIR,
          mainValue: getRankPower(uniqueNormVals[0], levelRank),
          bombPower: 0,
          length: 2,
        });
      }
    } else if (w === 1) {
      if (!hasJoker) {
        results.push({
          type: HAND_TYPES.PAIR,
          mainValue: getRankPower(normals[0].naturalValue, levelRank),
          bombPower: 0,
          length: 2,
        });
      }
    } else if (w === 2) {
      // 两张红桃逢人配作为一对级牌打出
      results.push({
        type: HAND_TYPES.PAIR,
        mainValue: 15,
        bombPower: 0,
        length: 2,
      });
    }
    return results;
  }

  // 3. 三张
  if (n === 3) {
    if (!hasJoker && uniqueNormVals.length === 1) {
      results.push({
        type: HAND_TYPES.TRIPLE,
        mainValue: getRankPower(uniqueNormVals[0], levelRank),
        bombPower: 0,
        length: 3,
      });
    }
    return results;
  }

  // 4. 天王炸（四王）
  if (n === 4 && w === 0 && normCounts.get(16) === 2 && normCounts.get(17) === 2) {
    results.push({
      type: HAND_TYPES.FOUR_KINGS,
      mainValue: 17,
      bombPower: 99,
      length: 4,
    });
    return results;
  }

  // 5. N张炸弹 (4 ~ 10 张)
  if (n >= 4 && n <= 10 && !hasJoker && uniqueNormVals.length === 1) {
    results.push({
      type: HAND_TYPES.BOMB,
      mainValue: getRankPower(uniqueNormVals[0], levelRank),
      bombPower: bombPowerForCount(n),
      length: n,
    });
  }

  // 6. 五张牌：同花顺 / 顺子 / 三带二
  if (n === 5) {
    // 6a. 同花顺与顺子（不含大小王且非百搭点数互不重复）
    if (!hasJoker && uniqueNormVals.length === normals.length) {
      const sameSuit = normals.length === 0 || normals.every((c) => c.suit === normals[0].suit);
      for (let i = STRAIGHT_SEQS.length - 1; i >= 0; i--) {
        const seq = STRAIGHT_SEQS[i];
        const set = new Set(seq.vals);
        if (uniqueNormVals.every((v) => set.has(v))) {
          if (sameSuit) {
            results.push({
              type: HAND_TYPES.STRAIGHT_FLUSH,
              mainValue: seq.high,
              bombPower: 3,
              length: 5,
            });
          }
          results.push({
            type: HAND_TYPES.STRAIGHT,
            mainValue: seq.high,
            bombPower: 0,
            length: 5,
          });
        }
      }
    }

    // 6b. 三带二（允许带一对小王或一对大王，但不允许逢人配变王）
    if (uniqueNormVals.length <= 2) {
      const candidateTriples = [];
      for (const r of NATURAL_RANKS) candidateTriples.push(r.value);
      const candidatePairs = [...candidateTriples, 16, 17];

      for (const tv of candidateTriples) {
        const cntT = normCounts.get(tv) || 0;
        if (cntT > 3) continue;
        // 检查剩余非百搭点数是否最多只有 1 种
        const otherVals = uniqueNormVals.filter((v) => v !== tv);
        if (otherVals.length > 1) continue;

        const pairChoices = otherVals.length === 1 ? [otherVals[0]] : candidatePairs.filter((p) => p !== tv);
        for (const pv of pairChoices) {
          if (pv === tv) continue;
          const cntP = normCounts.get(pv) || 0;
          if (cntP > 2) continue;
          if (pv >= 16 && cntP < 2) continue; // 百搭不能变大小王
          const need = (3 - cntT) + (2 - cntP);
          if (need === w) {
            results.push({
              type: HAND_TYPES.TRIPLE_PAIR,
              mainValue: getRankPower(tv, levelRank),
              bombPower: 0,
              length: 5,
            });
            break; // 对同一个 tv 记录一次即可
          }
        }
      }
    }
  }

  // 7. 六张牌：木板（三连对） / 钢板（二连三）
  if (n === 6 && !hasJoker) {
    // 7a. 木板（三连对）
    for (let i = TUBE_SEQS.length - 1; i >= 0; i--) {
      const seq = TUBE_SEQS[i];
      const set = new Set(seq.vals);
      if (!uniqueNormVals.every((v) => set.has(v))) continue;
      let need = 0;
      let ok = true;
      for (const v of seq.vals) {
        const c = normCounts.get(v) || 0;
        if (c > 2) { ok = false; break; }
        need += 2 - c;
      }
      if (ok && need === w) {
        results.push({
          type: HAND_TYPES.TUBE,
          mainValue: seq.high,
          bombPower: 0,
          length: 6,
        });
      }
    }

    // 7b. 钢板（二连三）
    for (let i = PLATE_SEQS.length - 1; i >= 0; i--) {
      const seq = PLATE_SEQS[i];
      const set = new Set(seq.vals);
      if (!uniqueNormVals.every((v) => set.has(v))) continue;
      let need = 0;
      let ok = true;
      for (const v of seq.vals) {
        const c = normCounts.get(v) || 0;
        if (c > 3) { ok = false; break; }
        need += 3 - c;
      }
      if (ok && need === w) {
        results.push({
          type: HAND_TYPES.PLATE,
          mainValue: seq.high,
          bombPower: 0,
          length: 6,
        });
      }
    }
  }

  // 按强度排序：炸弹权重 > 主点数
  results.sort((a, b) => {
    if (b.bombPower !== a.bombPower) return b.bombPower - a.bombPower;
    return b.mainValue - a.mainValue;
  });
  return results;
}

export function canBeat(playAnalysis, lastAnalysis) {
  if (!playAnalysis) return false;
  if (!lastAnalysis) return true;

  if (playAnalysis.bombPower > 0) {
    if (lastAnalysis.bombPower === 0) return true;
    if (playAnalysis.bombPower !== lastAnalysis.bombPower) {
      return playAnalysis.bombPower > lastAnalysis.bombPower;
    }
    return playAnalysis.mainValue > lastAnalysis.mainValue;
  }

  if (lastAnalysis.bombPower > 0) return false;
  return (
    playAnalysis.type === lastAnalysis.type &&
    playAnalysis.length === lastAnalysis.length &&
    playAnalysis.mainValue > lastAnalysis.mainValue
  );
}

/**
 * 解析玩家选中的牌：若跟牌则自动匹配能压过上家的最优合法解释；若首发则取最强解释
 */
export function resolvePlay(cards, lastAnalysis, levelRank) {
  const all = analyzeAllHands(cards, levelRank);
  if (all.length === 0) return null;
  if (!lastAnalysis) return all[0];
  const beating = all.filter((a) => canBeat(a, lastAnalysis));
  if (beating.length === 0) return null;
  return beating[0];
}

/**
 * 找出手里所有同花顺（用于界面“✨ 同花顺”一键提牌，也供 AI 与提示使用）
 */
export function findAllStraightFlushes(hand, levelRank, allowWildcards = true) {
  const wilds = allowWildcards ? hand.filter((c) => isWildcard(c, levelRank)) : [];
  const results = [];
  const seen = new Set();

  for (const s of ['S', 'H', 'C', 'D']) {
    const suitCards = hand.filter((c) => c.suit === s && !isWildcard(c, levelRank));
    const byNat = new Map();
    for (const c of suitCards) {
      if (!byNat.has(c.naturalValue)) byNat.set(c.naturalValue, c);
    }

    for (let i = STRAIGHT_SEQS.length - 1; i >= 0; i--) {
      const seq = STRAIGHT_SEQS[i];
      const present = [];
      let missing = 0;
      for (const v of seq.vals) {
        if (byNat.has(v)) present.push(byNat.get(v));
        else missing++;
      }
      if (missing === 0 || (missing <= wilds.length && present.length >= 3)) {
        const picked = [...present, ...wilds.slice(0, missing)];
        const key = picked.map((c) => c.id).sort((a, b) => a - b).join(',');
        if (!seen.has(key)) {
          seen.add(key);
          results.push({
            cards: picked,
            analysis: {
              type: HAND_TYPES.STRAIGHT_FLUSH,
              mainValue: seq.high,
              bombPower: 3,
              length: 5,
            },
            wildsUsed: missing,
          });
        }
      }
    }
  }

  // 优先不用百搭的同花顺，再按点数大到小
  results.sort((a, b) => a.wildsUsed - b.wildsUsed || b.analysis.mainValue - a.analysis.mainValue);
  return results;
}

/**
 * 进贡合法牌校验：除红桃级牌外，当前手牌中权值最大的单张
 */
export function getValidTributeCards(hand, levelRank) {
  const nonWild = hand.filter((c) => !isWildcard(c, levelRank));
  if (nonWild.length === 0) return hand;
  let maxPower = -1;
  for (const c of nonWild) {
    const p = getRankPower(c.naturalValue, levelRank);
    if (p > maxPower) maxPower = p;
  }
  return nonWild.filter((c) => getRankPower(c.naturalValue, levelRank) === maxPower);
}

/**
 * 还贡合法牌校验：自然点数 <= 10 且非逢人配（若手中全大于10，则放宽为任意非逢人配最小牌）
 */
export function getValidReturnTributeCards(hand, levelRank) {
  const smallNonWild = hand.filter(
    (c) => !isWildcard(c, levelRank) && c.naturalValue <= 10
  );
  if (smallNonWild.length > 0) return smallNonWild;
  const nonWild = hand.filter((c) => !isWildcard(c, levelRank));
  return nonWild.length > 0 ? nonWild : hand;
}

/**
 * 智能提示（支持全部掼蛋牌型 + 逢人配 + 炸弹/同花顺/天王炸按从小到大排序）
 */
export function findHints(hand, lastAnalysis, levelRank) {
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

  const results = [];
  const seen = new Set();
  const pushHint = (cards) => {
    const analysis = resolvePlay(cards, lastAnalysis, levelRank);
    if (!analysis) return;
    const key = cards.map((c) => c.id).sort((a, b) => a - b).join(',');
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ cards, analysis });
  };

  // 首发推荐
  if (!lastAnalysis) {
    // 顺子、木板、钢板、三带二、对子、单张按小到大推荐
    for (const seq of STRAIGHT_SEQS) {
      if (seq.vals.every((v) => byNat.has(v))) {
        pushHint(seq.vals.map((v) => byNat.get(v)[0]));
      }
    }
    for (const seq of TUBE_SEQS) {
      if (seq.vals.every((v) => byNat.has(v) && byNat.get(v).length >= 2)) {
        pushHint(seq.vals.flatMap((v) => byNat.get(v).slice(0, 2)));
      }
    }
    for (const seq of PLATE_SEQS) {
      if (seq.vals.every((v) => byNat.has(v) && byNat.get(v).length >= 3)) {
        pushHint(seq.vals.flatMap((v) => byNat.get(v).slice(0, 3)));
      }
    }
    for (const p of powers) {
      if (p <= 15 && byPower.get(p).length === 3) {
        const pairP = powers.find((k) => k !== p && byPower.get(k).length === 2);
        if (pairP !== undefined) pushHint([...byPower.get(p), ...byPower.get(pairP)]);
        else pushHint([...byPower.get(p)]);
      }
    }
    for (const p of powers) {
      if (byPower.get(p).length === 2) pushHint([...byPower.get(p)]);
    }
    for (const p of powers) {
      if (byPower.get(p).length === 1) pushHint([byPower.get(p)[0]]);
    }
    if (results.length === 0 && hand.length > 0) {
      pushHint([hand[hand.length - 1]]);
    }
    return results.map((r) => r.cards);
  }

  if (lastAnalysis.type === HAND_TYPES.FOUR_KINGS) return [];

  const { type, mainValue, bombPower } = lastAnalysis;

  // 1. 同牌型常规压制（先不消耗逢人配，再考虑用逢人配）
  if (bombPower === 0) {
    if (type === HAND_TYPES.SINGLE) {
      for (const p of powers) {
        if (p > mainValue) pushHint([byPower.get(p)[0]]);
      }
      if (15 > mainValue && wilds.length > 0) pushHint([wilds[0]]);
    } else if (type === HAND_TYPES.PAIR) {
      for (const p of powers) {
        if (p > mainValue && byPower.get(p).length >= 2) pushHint(byPower.get(p).slice(0, 2));
      }
      if (wilds.length >= 1) {
        for (const p of powers) {
          if (p <= 15 && p > mainValue && byPower.get(p).length === 1) {
            pushHint([byPower.get(p)[0], wilds[0]]);
          }
        }
      }
      if (15 > mainValue && wilds.length === 2) pushHint([...wilds]);
    } else if (type === HAND_TYPES.TRIPLE) {
      for (const p of powers) {
        if (p <= 15 && p > mainValue) {
          const arr = byPower.get(p);
          if (arr.length >= 3) pushHint(arr.slice(0, 3));
          else if (arr.length + wilds.length >= 3) pushHint([...arr, ...wilds.slice(0, 3 - arr.length)]);
        }
      }
    } else if (type === HAND_TYPES.TRIPLE_PAIR) {
      for (const p of powers) {
        if (p <= 15 && p > mainValue && byPower.get(p).length >= 3) {
          const pairP = powers.find((k) => k !== p && byPower.get(k).length === 2)
            ?? powers.find((k) => k !== p && byPower.get(k).length >= 2);
          if (pairP !== undefined) {
            pushHint([...byPower.get(p).slice(0, 3), ...byPower.get(pairP).slice(0, 2)]);
          }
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
        if (miss <= wilds.length) pushHint([...present, ...wilds.slice(0, miss)]);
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
        if (miss <= wilds.length) pushHint([...present, ...wilds.slice(0, miss)]);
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
        if (miss <= wilds.length) pushHint([...present, ...wilds.slice(0, miss)]);
      }
    }
  }

  // 2. 炸弹压制（四炸 -> 五炸 -> 同花顺 -> 六炸+ -> 天王炸）
  const bombCandidates = [];

  for (const p of powers) {
    if (p > 15) continue;
    const arr = byPower.get(p);
    // 不带百搭的纯炸弹
    if (arr.length >= 4) {
      bombCandidates.push(arr);
    }
    // 带百搭拼成更大炸弹
    for (let useW = 1; useW <= wilds.length; useW++) {
      if (arr.length + useW >= 4) {
        bombCandidates.push([...arr, ...wilds.slice(0, useW)]);
      }
    }
  }

  // 同花顺
  for (const sf of findAllStraightFlushes(hand, levelRank, true)) {
    bombCandidates.push(sf.cards);
  }

  // 天王炸
  if ((byPower.get(16)?.length || 0) === 2 && (byPower.get(17)?.length || 0) === 2) {
    bombCandidates.push([...byPower.get(16), ...byPower.get(17)]);
  }

  // 过滤出能压过的炸弹，按炸弹强度从小到大排
  const validBombs = [];
  for (const cards of bombCandidates) {
    const analysis = resolvePlay(cards, lastAnalysis, levelRank);
    if (analysis && analysis.bombPower > 0) {
      validBombs.push({ cards, analysis });
    }
  }
  validBombs.sort((a, b) => {
    if (a.analysis.bombPower !== b.analysis.bombPower) {
      return a.analysis.bombPower - b.analysis.bombPower;
    }
    return a.analysis.mainValue - b.analysis.mainValue;
  });

  for (const vb of validBombs) {
    pushHint(vb.cards);
  }

  return results.map((r) => r.cards);
}
