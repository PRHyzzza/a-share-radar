import type {BoardStats, MarketSnapshot, SentimentPayload} from '../src/shared/types.ts';
import type {StyleData} from '../src/shared/style-data.ts';
import {cycleDays, cycleTimeline} from '../src/shared/brief-cycle.ts';
import type {ReadSource} from './brief-snapshot.ts';
import {closeTime, readyTime} from './close-store.ts';
import {shDate} from './providers.ts';

// A dated statistics response can be served later. A full-market tape has no
// business date of its own, so every page must actually be from that session.
export function closedBoard(row: BoardStats | null | undefined, date: string, now: number) {
  return row?.date === date && Number.isSafeInteger(row.timestamp) &&
    row.timestamp >= closeTime(date) && row.timestamp <= now ? row : null;
}

export function closedMarket(row: MarketSnapshot | null | undefined, date: string, now: number) {
  if (row?.date !== date || !row.calendarVerified) return null;
  const stamps = [row.earliestTimestamp ?? row.timestamp, row.timestamp, row.latestTimestamp ?? row.timestamp];
  return stamps.every(ms => Number.isSafeInteger(ms) && ms >= closeTime(date) && ms <= now && shDate(ms) === date)
    ? row : null;
}

export async function loadCycle(styles: StyleData, board: BoardStats | null, market: MarketSnapshot | null,
  read: ReadSource, stopped: boolean, warnings: string[], clock: () => number) {
  const boards = new Map<string, BoardStats>(), markets = new Map<string, MarketSnapshot>();
  if (board) boards.set(board.date, board);
  if (market) markets.set(market.date, market);
  // Include one preceding day for the first visible session's comparisons.
  const dates = styles.dates.slice(-cycleDays - 1, -1).reverse();
  const deadline = clock() + 45000;
  for (const date of dates) {
    const saved = await read<SentimentPayload | null>('saved/breadth', {date}).catch(() => null);
    const m = closedMarket(saved?.market, date, clock());
    if (m) markets.set(date, m);
    const b = closedBoard(saved?.board, date, clock()) ??
      closedBoard(await read<BoardStats | null>('saved/board', {date}).catch(() => null), date, clock());
    if (b) boards.set(date, b);
  }
  if (!stopped) {
    for (const date of dates) {
      if (boards.has(date)) continue;
      if (clock() >= deadline) break;
      try {
        const row = await read<BoardStats>('close/board', {date});
        if (clock === Date.now) await readyTime([row?.timestamp]);
        const b = closedBoard(row, date, clock());
        if (b) boards.set(date, b);
      } catch (error) {
        const code = (error as {fuyaoCode?: number}).fuyaoCode;
        if (code === 3002) continue;
        warnings.push(code === 4001 || code === 2001 ? '历史统计授权或额度受限，已停止补取。' : '历史统计获取失败，已停止补取。');
        break;
      }
    }
  }
  const missing = dates.filter(d => !boards.has(d));
  if (missing.length) warnings.push('周期比较缺少 ' + missing.length + ' 日历史涨停统计，可重新同步补取。');
  return cycleTimeline(styles, boards, markets);
}
