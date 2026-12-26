import {fuyaoData, shDate, windowAt} from './providers.ts';
import type {GetJson} from './providers.ts';
import {validDate} from '../src/shared/rotation.ts';
import {boards, breadth} from '../src/shared/sentiment-stats.ts';
import type {BoardStats, HistoryPayload, MarketSnapshot, SentimentPayload} from '../src/shared/types.ts';

const limitPath = 'a-share/special-data/limit-up-statistics';

type Call = (path: string, params: Record<string, string>, kind: string) => Promise<any>;

async function scanMarket(call: Call): Promise<MarketSnapshot> {
  const rows: any[] = [], codes = new Set<string>();
  let total: number | undefined, date: string | undefined, timestamp = 0;
  // Use the actual number of returned rows, including suspended stocks.
  for (let page = 0; page < 80; page++) {
    const data = await call('a-share/prices/snapshot', {limit: '1000', offset: String(rows.length)}, '全市场快照');
    if (!Number.isSafeInteger(data?.total) || data.total <= 0 ||
       !Array.isArray(data.item) || !data.item.length ||
       !Number.isSafeInteger(data.timestamp) || data.timestamp <= 0)
      throw Error('全市场快照不完整。');
    total ??= data.total;
    date ??= shDate(data.timestamp);
    if (total !== data.total || shDate(data.timestamp) !== date || rows.length + data.item.length > total!)
      throw Error('快照分页跨日或股票总数变化，请重新同步。');
    for (const row of data.item) {
      if (!row?.thscode || codes.has(row.thscode)) throw Error('快照分页缺少代码或重复，请重新同步。');
      codes.add(row.thscode);
      rows.push(row);
    }
    timestamp = Math.max(timestamp, data.timestamp);
    if (rows.length === total) return {...breadth(rows), date, timestamp, universe: total};
  }
  throw Error('快照分页超过上限，未使用不完整数据。');
}

function client(key: string, get: GetJson | undefined, timeout: number): Call {
  const signal = AbortSignal.timeout(timeout);
  return (path, params, kind) => fuyaoData(key, path, params, kind, signal, get);
}

// The snapshot API only reports a ready time, not a trade date. Map that time onto the
// Shanghai trading calendar so weekend or holiday snapshots resolve to the last session.
async function tradingDate(timestamp: number, call: Call): Promise<string> {
  const day = shDate(timestamp);
  const compact = (ms: number) => shDate(ms).replaceAll('-', '');
  try {
    const data = await call('a-share/calendar/trading-days', {
      start_date: compact(timestamp - 30 * 86400000), end_date: compact(timestamp)
    }, '交易日历');
    const dates = parseTradingDates(data).filter(d => d <= day);
    return dates.at(-1) ?? day;
  } catch {
    return day;
  }
}

function parseTradingDates(data: any): string[] {
  if (!Array.isArray(data?.item)) return [];
  return [...new Set<string>(data.item.map((i: any) => String(i?.date).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3')))]
    .filter(validDate).sort();
}

export async function sentiment(key: string, get?: GetJson): Promise<SentimentPayload> {
  const call = client(key, get, 25000);
  let board: BoardStats | null = null, market: MarketSnapshot | null = null;
  const warnings: string[] = [];
  try {
    board = boards(await call(limitPath, {}, '涨停统计'));
  } catch (error) {
    // A missing capability need not block other capabilities. Stop on auth or rate limits.
    if (![2003, 3002, 5002, 5003].includes((error as Error & {fuyaoCode?: number}).fuyaoCode as number)) throw error;
    warnings.push((error as Error).message);
  }
  try {
    const snapshot = await scanMarket(call);
    market = {...snapshot, date: await tradingDate(snapshot.timestamp, call)};
  } catch (error) {
    if (!board) throw error;
    warnings.push(/^[一-鿿]/.test((error as Error).message) ? (error as Error).message : '快照获取失败。');
  }
  if (board && market && board.date !== market.date)
    warnings.push('涨停统计与快照日期不同，分别展示，暂不计算综合温度。');
  return {board, market, warnings};
}

// Only fetch historical breadth-independent statistics on explicit demand.
export async function history(key: string, get?: GetJson, now: number = Date.now()): Promise<HistoryPayload> {
  const call = client(key, get, 40000);
  const {end} = windowAt(now);
  const compact = (ms: number) => shDate(ms).replaceAll('-', '');
  const data = await call('a-share/calendar/trading-days', {
    start_date: compact(end - 45 * 86400000), end_date: compact(end)
  }, '交易日历');
  if (!Array.isArray(data?.item)) throw Error('交易日历格式异常。');
  const dates = parseTradingDates(data).filter(d => d <= shDate(end)).slice(-10);
  if (!dates.length) throw Error('暂无可用交易日。');
  const days: BoardStats[] = [];
  for (const date of dates) {
    const row = boards(await call(limitPath, {date}, '涨停统计'));
    if (row.date !== date) throw Error('历史统计日期与请求不一致。');
    days.push(row);
  }
  return {days};
}
