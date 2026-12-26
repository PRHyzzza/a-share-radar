// 行业量价（成交额）指标。纯函数，无 DOM 或网络依赖，仅供浏览器与服务端共用。
// 所有计算只读取截至索引 `t`（含当日）的数据，不使用未来交易日。
import type {MarketData} from './types.ts';

export const SIGNAL_BREAKOUT = '放量突破';
export const SIGNAL_PULLBACK = '缩量回调';
export const SIGNAL_DIVERGENCE = '量价背离';
export const volumeSignals: readonly string[] = [SIGNAL_BREAKOUT, SIGNAL_PULLBACK, SIGNAL_DIVERGENCE];

/** 20 日额比：当日成交额 ÷ 此前 20 个交易日日均成交额（不含当日）。 */
export const ratioWindow = 20;
/** 近 5 日变化：含当日的近 5 日合计对比此前 5 日合计。 */
export const changeWindow = 5;
/** 放量阈值：额比 ≥ 1.5 记为放量。 */
export const expansionThreshold = 1.5;
/** 缩量阈值：额比 ≤ 0.8 记为缩量。 */
export const contractionThreshold = 0.8;
export const emptyText = '—';

/** 成交额仅接受有限非负数；零是有效值。 */
export function validTurnover(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/** 空值、NaN、无穷、负数及非数值一律视为缺失（null），零保留并把 -0 规范为 0。 */
export function cleanTurnover(value: unknown): number | null {
  return validTurnover(value) ? (value === 0 ? 0 : value) : null;
}

const validPrice = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

function at(series: readonly (number | null)[] | undefined, index: number): number | null {
  if (!series || !Number.isInteger(index) || index < 0 || index >= series.length) return null;
  return cleanTurnover(series[index]);
}

/** 当日成交额；缺失或无效时为 null，零保留。 */
export function turnoverAt(series: readonly (number | null)[] | undefined, t: number): number | null {
  return at(series, t);
}

// Average over `count` consecutive sessions starting at `from`; any missing
// value in the window makes the whole average null (never a shorter window).
function mean(series: readonly (number | null)[] | undefined, from: number, count: number): number | null {
  let sum = 0;
  for (let i = from; i < from + count; i++) {
    const value = at(series, i);
    if (value === null) return null;
    sum += value;
  }
  return sum / count;
}

/**
 * 20 日额比：当日成交额 ÷ 此前 20 个交易日日均成交额（不含当日）。
 * 当日缺失、此前 20 日任一日缺失、或此前 20 日均值 ≤ 0 时为 null。
 */
export function amountRatio(series: readonly (number | null)[] | undefined, t: number): number | null {
  const current = at(series, t);
  if (current === null) return null;
  const base = mean(series, t - ratioWindow, ratioWindow);
  if (base === null || base <= 0) return null;
  return current / base;
}

/**
 * 近 5 日成交额变化（百分数）：（含当日的近 5 个交易日合计 ÷ 此前 5 个交易日合计 − 1）× 100。
 * 10 个交易日内任一日缺失、或此前 5 日合计 ≤ 0 时为 null。
 */
export function amountChange(series: readonly (number | null)[] | undefined, t: number): number | null {
  const recent = mean(series, t - changeWindow + 1, changeWindow);
  const prior = mean(series, t - 2 * changeWindow + 1, changeWindow);
  if (recent === null || prior === null || prior <= 0) return null;
  return 100 * (recent / prior - 1);
}

// Highest close of the 20 sessions before `t`; null when any is missing.
function priorHigh(prices: readonly (number | null)[] | undefined, t: number): number | null {
  if (!prices || !Number.isInteger(t) || t < ratioWindow || t > prices.length) return null;
  let high = -Infinity;
  for (let i = t - ratioWindow; i < t; i++) {
    const value = prices[i];
    if (!validPrice(value)) return null;
    if (value > high) high = value;
  }
  return high;
}

/**
 * 量价信号（仅使用截至当日的收盘价与成交额；额比缺失时一律为 null）：
 * - 放量突破：收盘价高于前一交易日，20 日额比 ≥ 1.5，且收盘价高于此前 20 个交易日最高收盘价；
 * - 缩量回调：收盘价低于前一交易日，20 日额比 ≤ 0.8；
 * - 量价背离：收盘价低于前一交易日且 20 日额比 ≥ 1.5（放量下跌），
 *   或收盘价高于前一交易日且 20 日额比 ≤ 0.8（缩量上涨）；
 * - 其余情况（含平盘、额比介于 0.8 与 1.5 之间、放量上涨但未突破）为 null。
 */
export function volumeSignal(prices: readonly (number | null)[] | undefined,
  amounts: readonly (number | null)[] | undefined, t: number): string | null {
  const ratio = amountRatio(amounts, t);
  if (ratio === null || !prices || !Number.isInteger(t) || t < 1 || t >= prices.length) return null;
  const now = prices[t], prev = prices[t - 1];
  if (!validPrice(now) || !validPrice(prev)) return null;
  if (now > prev) {
    if (ratio >= expansionThreshold) {
      const high = priorHigh(prices, t);
      return high !== null && now > high ? SIGNAL_BREAKOUT : null;
    }
    return ratio <= contractionThreshold ? SIGNAL_DIVERGENCE : null;
  }
  if (now < prev) {
    if (ratio >= expansionThreshold) return SIGNAL_DIVERGENCE;
    return ratio <= contractionThreshold ? SIGNAL_PULLBACK : null;
  }
  return null;
}

export interface VolumeStats {
  turnover: number | null;
  amountRatio: number | null;
  amountChange: number | null;
  volumeSignal: string | null;
}

/** 截至 `t` 的全部量价字段；价格用于量价信号，成交额序列可缺失。 */
export function volumeStats(prices: readonly (number | null)[] | undefined,
  amounts: readonly (number | null)[] | undefined, t: number): VolumeStats {
  return {
    turnover: turnoverAt(amounts, t),
    amountRatio: amountRatio(amounts, t),
    amountChange: amountChange(amounts, t),
    volumeSignal: volumeSignal(prices, amounts, t)
  };
}

/** One row's volume fields, aligned with `data.dates`. Without `turnovers` all are null. */
export function rowVolume(data: MarketData, code: string, t: number): VolumeStats {
  return volumeStats(data.prices[code], data.turnovers?.[code], t);
}

export function formatTurnover(value: number | null | undefined): string {
  const amount = cleanTurnover(value);
  return amount === null ? emptyText : (amount / 1e8).toFixed(2) + ' 亿';
}

export function formatAmountRatio(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : emptyText;
}

export function formatAmountChange(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value)
    ? (value >= 0 ? '+' : '') + value.toFixed(2) + '%' : emptyText;
}
