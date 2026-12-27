import {validDate} from './rotation.ts';
import type {BoardLevel, BoardStats, BreadthStats, MarketSnapshot, SnapshotRow} from './types.ts';

const pageLevels = ['one', 'two', 'three', 'four', 'five_plus'];

function count(n: unknown): number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw Error('涨停统计家数无效。');
  return n;
}

function ratio(n: unknown): number | null {
  if (n === null) return null;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1) throw Error('涨停统计比例无效。');
  return n;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export function boards(data: any): BoardStats {
  if (!validDate(data?.trade_date) || !Number.isSafeInteger(data.timestamp) || data.timestamp <= 0 ||
     !Array.isArray(data.page_boards) || !Array.isArray(data.exact_boards))
    throw Error('同花顺涨停统计格式异常。');
  const map = new Map<string, any>();
  for (const row of data.page_boards) {
    if (!pageLevels.includes(row?.board_level) || map.has(row.board_level)) throw Error('连板档位无效或重复。');
    map.set(row.board_level, row);
  }
  const levels: BoardLevel[] = pageLevels.map((key, i) => {
    const row = map.get(key);
    return {level: i + 1, count: row ? count(row.stock_count) : null, rate: row ? ratio(row.promotion_rate) : null};
  });
  let highest: number | null = null;
  for (const row of data.exact_boards) {
    if (!Number.isSafeInteger(row?.board_num) || row.board_num < 1) throw Error('精确连板高度无效。');
    if (count(row.stock_count) > 0) highest = Math.max(highest ?? 0, row.board_num);
  }
  return {
    date: data.trade_date, timestamp: data.timestamp, sealed: count(data.limit_up_stock_count),
    opened: count(data.open_stock_count), touched: count(data.touched_limit_up_stock_count),
    sealRate: ratio(data.seal_rate), levels, highest
  };
}

function binIndex(p: number): number {
  if (p === 0) return 4;
  const a = Math.abs(p), step = a >= 7 ? 4 : a >= 5 ? 3 : a >= 3 ? 2 : 1;
  return 4 + Math.sign(p) * step;
}

export function breadth(rows: any[]): BreadthStats {
  const seen = new Set<string>(), changes: number[] = [], bins = Array(9).fill(0);
  let turnover: number | null = 0, up = 0, down = 0;
  for (const row of rows) {
    if (typeof row?.thscode !== 'string' || !row.thscode || seen.has(row.thscode)) continue;
    // Suspended or zero-volume stocks are excluded completely. Turnover is independent
    // of price-change validity: a traded stock with a missing change still contributes.
    if (!Number.isFinite(row.volume) || row.volume <= 0) continue;
    seen.add(row.thscode);
    // Incomplete amounts should not be displayed as full-market turnover.
    if (!Number.isFinite(row.turnover) || row.turnover < 0) turnover = null;
    else if (turnover !== null) turnover += row.turnover;
    const p = row.price_change_ratio_pct;
    if (!Number.isFinite(p)) continue;
    bins[binIndex(p)]++;
    changes.push(p);
    if (p > 0) up++;
    if (p < 0) down++;
  }
  const total = changes.length;
  if (!total) throw Error('快照中暂无有效成交记录。');
  changes.sort((a, b) => a - b);
  const median = (changes[Math.floor((total - 1) / 2)] + changes[Math.floor(total / 2)]) / 2;
  return {total, up, down, flat: total - up - down, median, turnover, bins};
}

/** Valid turnover amount coverage among unique traded stocks, independent of price change. */
export function turnoverCoverage(rows: SnapshotRow[]): {valid: number; total: number} {
  const seen = new Set<string>();
  let valid = 0, total = 0;
  for (const row of rows) {
    if (!row || typeof row.thscode !== 'string' || !row.thscode || seen.has(row.thscode)) continue;
    if (typeof row.volume !== 'number' || !Number.isFinite(row.volume) || row.volume <= 0) continue;
    seen.add(row.thscode);
    total++;
    if (typeof row.turnover === 'number' && Number.isFinite(row.turnover) && row.turnover >= 0) valid++;
  }
  return {valid, total};
}

// Engineering policy, not an exchange rule: intraday sources more than 15 minutes apart
// are treated as different points in the session and are not combined into one score.
export const INTRADAY_GAP_MS = 15 * 60 * 1000;

function intraday(timestamp: number, tradeDate: string): boolean {
  if (!Number.isFinite(timestamp)) return false;
  const iso = new Date(timestamp + 28800000).toISOString();
  return iso.slice(0, 10) === tradeDate && iso.slice(11, 19) < '15:00:00';
}

/** Why the composite temperature cannot be scored, or null when it can. */
export function temperatureReason(board: BoardStats | null | undefined, market: MarketSnapshot | null | undefined): string | null {
  if (!board && !market) return '缺少涨停统计与全市场快照，暂不评分。';
  if (!board) return '缺少涨停统计，暂不评分。';
  if (!market) return '缺少全市场快照，暂不评分。';
  if (board.date !== market.date) return '涨停统计与全市场快照日期不同，暂不评分。';
  if (market.calendarVerified === false) return '交易日历不可用，快照交易日未核实，暂不评分。';
  const auctionEnd = Date.parse(market.date + 'T09:25:00+08:00');
  if (Math.min(board.timestamp, market.earliestTimestamp ?? market.timestamp) < auctionEnd)
    return '开盘竞价尚未结束，盘前行情可能沿用上一交易日，暂不评分。';
  if (board.sealRate == null) return '涨停统计缺少封板率，暂不评分。';
  if (!(market.total > 0)) return '全市场快照缺少有效家数，暂不评分。';
  const earliest = market.earliestTimestamp ?? market.timestamp;
  const latest = market.latestTimestamp ?? market.timestamp;
  const times = [board.timestamp, market.timestamp, earliest, latest].filter(Number.isFinite);
  const anyIntraday = intraday(board.timestamp, board.date) || intraday(market.timestamp, market.date) ||
    intraday(earliest, market.date) || intraday(latest, market.date);
  // After-close or weekend data is final for the session, so different ready times
  // are not penalised. Only clearly different intraday observation times block scoring.
  if (anyIntraday && times.length && Math.max(...times) - Math.min(...times) > INTRADAY_GAP_MS)
    return '盘中数据就绪时间相差超过 15 分钟，暂不评分。';
  return null;
}

export function temperatureScore(board: BoardStats | null | undefined, market: MarketSnapshot | null | undefined): number | null {
  if (temperatureReason(board, market) !== null) return null;
  return Math.round(60 * market!.up / market!.total + 40 * board!.sealRate!);
}
