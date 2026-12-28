// AI-2 本地纯计算：按沪深300当日/近3日涨跌与每日涨停、广度快照推导市场周期阶段。
// 只读取各交易日及以前的数据；缺失保持 null，不前填、不跨缺口比较、不补零。
import type {BoardStats, MarketSnapshot} from './types.ts';
import type {StyleData} from './style-data.ts';
import {gain} from './style-math.ts';

export type Phase = '冰点' | '修复' | '启动' | '主升' | '高潮' | '分歧' | '退潮';
export const cycleRiskNames = {R4: '高位退潮', R5: '市场广度恶化'} as const;

export interface CycleDay {
  date: string;
  phase: Phase | null;
  reason: string;
  counter: string | null;
  missing: string[];
  change: number | null;
  recent: number | null;
  sealed: number | null;
  sealRate: number | null;
  highest: number | null;
  breadth: number | null;
  risks: {id: keyof typeof cycleRiskNames; detail: string}[];
}

const BENCHMARK = '000300.SH';
const RECENT_DAYS = 3;
export const cycleDays = 30;
const EPS = 1e-9;

// 产品阈值（非交易所规则），用于把可观察指标映射为七个互斥候选阶段。
// 判定优先级：高潮 > 退潮 > 冰点 > 分歧 > 主升 > 启动 > 修复；均不命中时为 null。
// 沪深300 当日/近3日涨跌（%）
const INDEX_SURGE = 1.0;
const INDEX_UP = 0.5;
const INDEX_FREEZE = -1.0;
const STABILIZE_MIN = -0.5;
const STABILIZE_MAX = 0.5;
const RECENT_STRONG = 1.5;
const RECENT_WEAK = -1.0;
// 封板家数（家）
const SEALED_FREEZE = 30;
const SEALED_START = 40;
const SEALED_MID = 50;
const SEALED_HIGH = 80;
const SEALED_DROP = 15;
const SEALED_IMPROVE = 5;
// 封板率（0~1）及变化（0~1，1 = 100 个百分点）
const RATE_FREEZE = 0.70;
const RATE_START = 0.65;
const RATE_MID = 0.75;
const RATE_HIGH = 0.85;
const RATE_DROP = 0.10;
const RATE_IMPROVE = 0.03;
// 风险阈值：最高板自 >=5 板至少降 2 板；上涨占比下降 >=15 个百分点。
const HIGH_RETREAT_FROM = 5;
const HIGH_RETREAT_DROP = 2;
const BREADTH_DROP = 0.15;
const BREADTH_HALF = 0.5;

const atLeast = (value: number, threshold: number): boolean => value >= threshold - EPS;
const atMost = (value: number, threshold: number): boolean => value <= threshold + EPS;
const validCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const validRate = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
const clean = (value: number): number => Math.abs(value) < EPS ? 0 : value;

// Preserve the direction of small moves, e.g. +0.0013% must not appear as +0%.
export function displayChange(value: number): string {
  const n = clean(value);
  return n !== 0 && Math.abs(n) < 0.005 ? n.toPrecision(2) : n.toFixed(2);
}
const fmt = (value: number): string => String(Number(displayChange(value)));
const signedNum = (value: number): string => {
  const n = clean(value);
  return `${n > 0 ? '+' : ''}${fmt(n)}`;
};
const signedPct = (value: number): string => signedNum(value) + '%';
const ratePct = (rate: number): string => `${fmt(rate * 100)}%`;

// 近3日收益要求窗口内每个收盘价都有效，遇到缺口不跨期拼接。
function recentChange(styles: StyleData, t: number): number | null {
  for (let k = t - RECENT_DAYS + 1; k <= t; k++)
    if (gain(styles, BENCHMARK, k, 1) === null) return null;
  return gain(styles, BENCHMARK, t, RECENT_DAYS);
}

interface BoardRead {
  sealed: number | null;
  sealRate: number | null;
  highest: number | null;
  note: string | null;
}

const EMPTY_BOARD: BoardRead = {sealed: null, sealRate: null, highest: null, note: null};

function readBoard(boards: ReadonlyMap<string, BoardStats>, date: string): BoardRead {
  const board = boards.get(date);
  if (!board) return EMPTY_BOARD;
  if (board.date !== date) {
    return {...EMPTY_BOARD, note: `涨停统计日期 ${board.date} 与交易日 ${date} 不符`};
  }
  return {
    sealed: validCount(board.sealed) ? board.sealed : null,
    sealRate: validRate(board.sealRate) ? board.sealRate : null,
    highest: validCount(board.highest) ? board.highest : null,
    note: null
  };
}

interface MarketRead {
  breadth: number | null;
  note: string | null;
}

function readMarket(markets: ReadonlyMap<string, MarketSnapshot>, date: string): MarketRead {
  const market = markets.get(date);
  if (!market) return {breadth: null, note: null};
  if (market.date !== date) {
    return {breadth: null, note: `全市场快照日期 ${market.date} 与交易日 ${date} 不符`};
  }
  if (market.calendarVerified !== true) {
    return {breadth: null, note: `交易日历未核实，未采用 ${date} 市场广度`};
  }
  const total = market.total, up = market.up;
  if (!validCount(total) || total === 0 || !validCount(up) || up > total) {
    return {breadth: null, note: null};
  }
  return {breadth: clean(up / total), note: null};
}

interface Signals {
  change: number | null;
  recent: number | null;
  sealed: number | null;
  sealRate: number | null;
  sealedChange: number | null;
  sealRateChange: number | null;
  breadth: number | null;
}

function conflictFor(s: Signals): string | null {
  const {change, recent, sealed, sealRate, sealedChange, sealRateChange, breadth} = s;
  const parts: string[] = [];
  if (change !== null && breadth !== null &&
      ((change > 0 && breadth < BREADTH_HALF) || (change < 0 && breadth > BREADTH_HALF))) {
    parts.push(`广度与指数方向冲突，沪深300当日 ${signedPct(change)}，上涨家数占比 ${ratePct(breadth)}`);
  }
  if (change !== null && change > 0 && sealRate !== null && sealRate < RATE_START - EPS) {
    parts.push(`指数上涨但封板率仅 ${ratePct(sealRate)}（低于 ${ratePct(RATE_START)}）`);
  }
  if (change !== null && change < 0 && sealed !== null && sealed >= SEALED_HIGH) {
    parts.push(`指数下跌但封板 ${sealed} 家仍不低于 ${SEALED_HIGH} 家`);
  }
  if (change !== null && change > 0 && sealedChange !== null && sealedChange < 0) {
    parts.push(`指数上涨但封板家数较前一交易日减少 ${fmt(Math.abs(sealedChange))} 家`);
  }
  if (change !== null && change < 0 && sealedChange !== null && sealedChange > 0) {
    parts.push(`指数下跌但封板家数较前一交易日增加 ${fmt(sealedChange)} 家`);
  }
  if (change !== null && change > 0 && sealRateChange !== null && sealRateChange < -EPS) {
    parts.push(`指数上涨但封板率较前一交易日下降 ${fmt(Math.abs(sealRateChange) * 100)} 个百分点`);
  }
  if (change !== null && change < 0 && sealRateChange !== null && sealRateChange > EPS) {
    parts.push(`指数下跌但封板率较前一交易日上升 ${fmt(sealRateChange * 100)} 个百分点`);
  }
  if (change !== null && recent !== null &&
      ((atLeast(change, INDEX_UP) && atMost(recent, RECENT_WEAK)) ||
       (atMost(change, -INDEX_UP) && atLeast(recent, RECENT_STRONG)))) {
    parts.push(`沪深300当日 ${signedPct(change)} 与近3日累计 ${signedPct(recent)} 方向相反`);
  }
  return parts.length ? parts.join('。') : null;
}

interface Metrics {
  change: number;
  recent: number | null;
  sealed: number;
  sealRate: number;
  sealedChange: number | null;
  sealRateChange: number | null;
}

// 返回命中的唯一阶段及阈值依据；所有条件都不满足时返回 null。
function classify(m: Metrics): {phase: Phase; basis: string} | null {
  const {change, recent, sealed, sealRate, sealedChange, sealRateChange} = m;
  if (atLeast(change, INDEX_SURGE) && sealed >= SEALED_HIGH && atLeast(sealRate, RATE_HIGH)) {
    return {phase: '高潮', basis:
      `沪深300当日 ${signedPct(change)} ≥ ${signedPct(INDEX_SURGE)}，封板 ${sealed} 家 ≥ ${SEALED_HIGH} 家，` +
      `封板率 ${ratePct(sealRate)} ≥ ${ratePct(RATE_HIGH)}，命中高潮阈值`};
  }
  const sealedFall = sealedChange !== null && atMost(sealedChange, -SEALED_DROP);
  const rateFall = sealRateChange !== null && atMost(sealRateChange, -RATE_DROP);
  if (change < 0 && (sealedFall || rateFall)) {
    const drops: string[] = [];
    if (sealedFall) drops.push(`封板家数较前一交易日 ${signedNum(sealedChange!)} 家（≤ -${SEALED_DROP} 家）`);
    if (rateFall) drops.push(`封板率较前一交易日 ${signedNum(sealRateChange! * 100)} 个百分点（≤ -${fmt(RATE_DROP * 100)} 个百分点）`);
    return {phase: '退潮', basis:
      `沪深300当日 ${signedPct(change)} 收跌，${drops.join('、')}，命中退潮阈值`};
  }
  if (atMost(change, INDEX_FREEZE) && sealed <= SEALED_FREEZE && atMost(sealRate, RATE_FREEZE)) {
    return {phase: '冰点', basis:
      `沪深300当日 ${signedPct(change)} ≤ ${signedPct(INDEX_FREEZE)}，封板 ${sealed} 家 ≤ ${SEALED_FREEZE} 家，` +
      `封板率 ${ratePct(sealRate)} ≤ ${ratePct(RATE_FREEZE)}，命中冰点阈值`};
  }
  if (atMost(change, 0) && sealed >= SEALED_MID && atLeast(sealRate, RATE_MID)) {
    return {phase: '分歧', basis:
      `沪深300当日 ${signedPct(change)} ≤ 0%，封板 ${sealed} 家 ≥ ${SEALED_MID} 家，` +
      `封板率 ${ratePct(sealRate)} ≥ ${ratePct(RATE_MID)}，指数未涨而涨停结构仍强，命中分歧阈值`};
  }
  const mainUp = atLeast(change, INDEX_UP) ||
    (recent !== null && atLeast(recent, RECENT_STRONG) && change > 0);
  if (sealed >= SEALED_MID && atLeast(sealRate, RATE_MID) && mainUp) {
    const why = atLeast(change, INDEX_UP)
      ? `沪深300当日 ${signedPct(change)} ≥ ${signedPct(INDEX_UP)}`
      : `近3日累计 ${signedPct(recent!)} ≥ ${signedPct(RECENT_STRONG)} 且当日上涨 ${signedPct(change)}`;
    return {phase: '主升', basis:
      `封板 ${sealed} 家 ≥ ${SEALED_MID} 家，封板率 ${ratePct(sealRate)} ≥ ${ratePct(RATE_MID)}，` +
      `${why}，命中主升阈值`};
  }
  const sealedUp = sealedChange !== null && atLeast(sealedChange, SEALED_IMPROVE);
  const rateUp = sealRateChange !== null && atLeast(sealRateChange, RATE_IMPROVE);
  if (change > 0 && sealed >= SEALED_START && atLeast(sealRate, RATE_START) && (sealedUp || rateUp)) {
    const ups: string[] = [];
    if (sealedUp) ups.push(`封板家数较前一交易日 ${signedNum(sealedChange!)} 家（≥ +${SEALED_IMPROVE} 家）`);
    if (rateUp) ups.push(`封板率较前一交易日 ${signedNum(sealRateChange! * 100)} 个百分点（≥ +${fmt(RATE_IMPROVE * 100)} 个百分点）`);
    return {phase: '启动', basis:
      `沪深300当日 ${signedPct(change)} 收涨，封板 ${sealed} 家 ≥ ${SEALED_START} 家，` +
      `封板率 ${ratePct(sealRate)} ≥ ${ratePct(RATE_START)}，${ups.join('、')}，较前一交易日改善，命中启动阈值`};
  }
  if (recent !== null && atMost(recent, RECENT_WEAK) && atLeast(change, STABILIZE_MIN) &&
      atMost(change, STABILIZE_MAX) && sealed >= SEALED_START && atLeast(sealRate, RATE_START)) {
    return {phase: '修复', basis:
      `近3日累计 ${signedPct(recent)} ≤ ${signedPct(RECENT_WEAK)}，沪深300当日 ${signedPct(change)} ` +
      `处于 ${signedPct(STABILIZE_MIN)} 至 ${signedPct(STABILIZE_MAX)} 区间，` +
      `封板 ${sealed} 家 ≥ ${SEALED_START} 家、封板率 ${ratePct(sealRate)} ≥ ${ratePct(RATE_START)} 但尚未确认启动，命中修复阈值`};
  }
  return null;
}

/**
 * 生成截至 styles 最后一天的周期时间线（最多末30个交易日，升序）。
 * 每个交易日只使用当日及以前的数据，缺失字段显式保留为 null。
 */
export function cycleTimeline(
  styles: StyleData,
  boards: ReadonlyMap<string, BoardStats>,
  markets: ReadonlyMap<string, MarketSnapshot>
): CycleDay[] {
  const {dates} = styles;
  const all: CycleDay[] = [];

  for (let i = Math.max(0, dates.length - cycleDays); i < dates.length; i++) {
    const date = dates[i];
    const change = gain(styles, BENCHMARK, i, 1);
    const recent = recentChange(styles, i);
    const board = readBoard(boards, date);
    const market = readMarket(markets, date);
    const prevDate = i > 0 ? dates[i - 1] : null;
    const prevBoard = prevDate === null ? EMPTY_BOARD : readBoard(boards, prevDate);
    const prevBreadth = prevDate === null ? null : readMarket(markets, prevDate).breadth;

    const sealed = board.sealed, sealRate = board.sealRate, highest = board.highest;
    const breadth = market.breadth;
    // 变化只与紧邻的上一交易日比较；上一日缺值时不跨缺口回退寻找更早数据。
    const sealedChange = prevDate !== null && sealed !== null && prevBoard.sealed !== null
      ? clean(sealed - prevBoard.sealed) : null;
    const sealRateChange = prevDate !== null && sealRate !== null && prevBoard.sealRate !== null
      ? clean(sealRate - prevBoard.sealRate) : null;

    const missing: string[] = [];
    if (change === null) missing.push('沪深300当日涨跌');
    if (recent === null) missing.push('沪深300近3日涨跌');
    if (sealed === null) missing.push('封板家数');
    if (sealRate === null) missing.push('封板率');
    if (highest === null) missing.push('最高连板');
    if (breadth === null) missing.push('市场广度');

    let phase: Phase | null = null;
    let basis: string;
    if (change === null || sealed === null || sealRate === null) {
      basis = '当日指数或涨停统计不完整，暂不判定阶段';
    } else {
      const verdict = classify({change, recent, sealed, sealRate, sealedChange, sealRateChange});
      phase = verdict?.phase ?? null;
      basis = verdict ? verdict.basis : '现有数据未匹配阶段规则';
      if (prevDate && (sealedChange === null || sealRateChange === null))
        basis += '。前一交易日涨停统计不完整，仅使用可核实的条件';
    }

    const reason = [board.note, market.note, basis].filter(Boolean).join('。') + '。';
    const counter = conflictFor({change, recent, sealed, sealRate, sealedChange, sealRateChange, breadth});

    const risks: CycleDay['risks'] = [];
    if (prevDate !== null) {
      if (prevBoard.highest !== null && highest !== null &&
          prevBoard.highest >= HIGH_RETREAT_FROM && prevBoard.highest - highest >= HIGH_RETREAT_DROP) {
        risks.push({id: 'R4', detail: `最高连板由 ${prevBoard.highest} 板降至 ${highest} 板，下降 ${prevBoard.highest - highest} 板`});
      }
      if (prevBreadth !== null && breadth !== null && atLeast(prevBreadth - breadth, BREADTH_DROP)) {
        risks.push({id: 'R5', detail:
          `上涨家数占比由 ${ratePct(prevBreadth)} 降至 ${ratePct(breadth)}，` +
          `下降 ${fmt((prevBreadth - breadth) * 100)} 个百分点`
        });
      }
    }

    all.push({date, phase, reason, counter, missing, change, recent, sealed, sealRate, highest, breadth, risks});
  }

  return all;
}
