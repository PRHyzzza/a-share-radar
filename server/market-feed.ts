import {fuyaoData, parseTradingDates, shDate, windowAt} from './providers.ts';
import type {GetJson} from './providers.ts';
import {makeTape} from './industry.ts';
import {boards, breadth, temperatureReason, turnoverCoverage} from '../src/shared/sentiment-stats.ts';
import type {BoardStats, HistoryPayload, MarketSnapshot, SentimentPayload, SnapshotRow} from '../src/shared/types.ts';

const limitPath = 'a-share/special-data/limit-up-statistics';
const compact = (ms: number) => shDate(ms).replaceAll('-', '');

type Call = (path: string, params: Record<string, string>, kind: string) => Promise<any>;

// Authentication failures and daily/rate limits must stop the request instead of
// being swallowed as a missing capability.
function fatal(error: unknown): boolean {
  const e = error as Error & {fuyaoCode?: number};
  return e?.fuyaoCode === 2001 || e?.fuyaoCode === 4001;
}

interface ScannedMarket {
  snapshot: MarketSnapshot;
  rows: SnapshotRow[];
}

async function scanMarket(call: Call): Promise<ScannedMarket> {
  const rows: SnapshotRow[] = [], codes = new Set<string>();
  let total = 0, date: string | undefined, earliest = Infinity, latest = 0;
  // Use the actual number of returned rows, including suspended stocks.
  for (let page = 0; page < 80; page++) {
    const data = await call('a-share/prices/snapshot', {limit: '1000', offset: String(rows.length)}, '全市场快照');
    if (!Number.isSafeInteger(data?.total) || data.total <= 0 ||
       !Array.isArray(data.item) || !data.item.length ||
       !Number.isSafeInteger(data.timestamp) || data.timestamp <= 0)
      throw Error('全市场快照不完整。');
    date ??= shDate(data.timestamp);
    // The live upstream total can drift by a stock or two between pages, so
    // only the current page's total is checked against the offset.
    if (shDate(data.timestamp) !== date || rows.length + data.item.length > data.total)
      throw Error('快照分页跨日或股票总数变化，请重新同步。');
    // Keep the earliest and latest ready times across pages to detect intraday mixes.
    earliest = Math.min(earliest, data.timestamp);
    latest = Math.max(latest, data.timestamp);
    for (const row of data.item) {
      if (!row?.thscode || codes.has(row.thscode)) throw Error('快照分页缺少代码或重复，请重新同步。');
      codes.add(row.thscode);
      rows.push(row as SnapshotRow);
    }
    total = data.total;
    if (rows.length === total) {
      return {
        rows,
        snapshot: {
          ...breadth(rows), turnoverCoverage: turnoverCoverage(rows), date: date!, timestamp: latest,
          earliestTimestamp: earliest, latestTimestamp: latest, universe: total
        }
      };
    }
  }
  throw Error('快照分页超过上限，未使用不完整数据。');
}

function client(key: string, get: GetJson | undefined, timeout: number): Call {
  const signal = AbortSignal.timeout(timeout);
  return (path, params, kind) => fuyaoData(key, path, params, kind, signal, get);
}

interface ResolvedDate {
  date: string;
  verified: boolean;
  previous?: string;
  beforePrevious?: string;
}

// The snapshot API only reports a ready time, not a trade date. Map that time onto the
// Shanghai trading calendar so weekend or holiday snapshots resolve to the last session.
// A non-fatal calendar failure leaves the date unverified so the UI will not score it.
async function tradingDate(timestamp: number, call: Call): Promise<ResolvedDate> {
  const day = shDate(timestamp);
  try {
    const data = await call('a-share/calendar/trading-days', {
      start_date: compact(timestamp - 30 * 86400000), end_date: compact(timestamp)
    }, '交易日历');
    if (!Array.isArray(data?.item)) return {date: day, verified: false};
    const dates = parseTradingDates(data).filter(d => d <= day);
    const resolved = dates.at(-1);
    return resolved
      ? {date: resolved, verified: true, previous: dates.at(-2), beforePrevious: dates.at(-3)}
      : {date: day, verified: false};
  } catch (error) {
    if (fatal(error)) throw error;
    return {date: day, verified: false};
  }
}

// Intraday tasks need today's session, even before a daily candle exists.
export function monitorSession(key:string, now=Date.now(), get?:GetJson) {
  return tradingDate(now, client(key, get, 15000));
}

async function loadTape(key: string, get?: GetJson) {
  const call = client(key, get, 25000);
  const {rows, snapshot} = await scanMarket(call);
  const resolved = await tradingDate(snapshot.timestamp, call);
  const market = {...snapshot, date: resolved.date, calendarVerified: resolved.verified};
  return {...makeTape(rows, market), previous: resolved.previous, beforePrevious: resolved.beforePrevious};
}

// Both pages reuse one full scan. The 15:00 close invalidates even an in-flight scan.
export function sharedTape(key: string, get?: GetJson) {
  let scan: {session: string; until: number; data: ReturnType<typeof loadTape>} | undefined;
  return () => {
    const now = Date.now();
    const session = shDate(windowAt(now).end);
    if (scan && scan.session === session && scan.until > now) return scan.data;
    const data = loadTape(key, get);
    scan = {session, until: Infinity, data};
    data.then(
      () => { if (scan?.data === data) scan.until = Date.now() + 60000; },
      () => { if (scan?.data === data) scan = undefined; }
    );
    return data;
  };
}

export async function sentiment(key: string, get?: GetJson,
  tape = () => loadTape(key, get)): Promise<SentimentPayload> {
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
    market = (await tape()).market;
  } catch (error) {
    if (!board || fatal(error)) throw error;
    warnings.push(/^[一-鿿]/.test((error as Error).message) ? (error as Error).message : '快照获取失败。');
  }
  if (board && market) {
    if (board.date !== market.date)
      warnings.push('涨停统计与快照日期不同，分别展示，暂不计算综合温度。');
    else {
      const reason = temperatureReason(board, market);
      if (reason) warnings.push(reason);
    }
  }
  return {board, market, warnings};
}

const historyStores = new WeakMap<GetJson, Map<string, BoardStats>>();
const defaultHistoryStore = new Map<string, BoardStats>();

function historyStore(get?: GetJson): Map<string, BoardStats> {
  if (!get) return defaultHistoryStore;
  let store = historyStores.get(get);
  if (!store) {
    store = new Map();
    historyStores.set(get, store);
  }
  return store;
}

function remember(store: Map<string, BoardStats>, row: BoardStats) {
  store.set(row.date, row);
  if (store.size > 30) store.delete([...store.keys()].sort()[0]);
}

// Only fetch historical breadth-independent statistics on explicit demand.
export async function history(key: string, get?: GetJson, now: number = Date.now(),
  store = historyStore(get)): Promise<HistoryPayload> {
  const call = client(key, get, 40000);
  const {end} = windowAt(now);
  const data = await call('a-share/calendar/trading-days', {
    start_date: compact(end - 45 * 86400000), end_date: compact(end)
  }, '交易日历');
  if (!Array.isArray(data?.item)) throw Error('交易日历格式异常。');
  const dates = parseTradingDates(data).filter(d => d <= shDate(end)).slice(-10);
  if (!dates.length) throw Error('暂无可用交易日。');
  const days: BoardStats[] = [];
  const missing: string[] = [];
  let skipped: unknown;
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i];
    const cached = store.get(date);
    if (cached && cached.date === date) {
      days.push(cached);
      continue;
    }
    try {
      const row = boards(await call(limitPath, {date}, '涨停统计'));
      if (row.date !== date) throw Error('历史统计日期与请求不一致。');
      remember(store, row);
      days.push(row);
    } catch (error) {
      const code = (error as Error & {fuyaoCode?: number}).fuyaoCode;
      // A session that is not ready yet (3002) is kept as an explicit gap so earlier
      // sessions still display and a retry can fill it. Auth/limit errors always stop.
      if (code === 3002) {
        missing.push(date);
        skipped = error;
        continue;
      }
      throw error;
    }
  }
  if (!days.length) {
    if (skipped) throw skipped;
    throw Error('暂无可用涨停统计。');
  }
  const payload: HistoryPayload = {days, dates};
  if (missing.length) {
    payload.missing = missing;
    payload.warnings = ['交易日 ' + missing.join('、') + ' 的涨停统计尚未就绪（3002），已展示其余 ' +
      days.length + ' 日，可稍后重试补取。'];
  }
  return payload;
}
