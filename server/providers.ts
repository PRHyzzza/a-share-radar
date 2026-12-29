import {createHash} from 'node:crypto';
import {AsyncLocalStorage} from 'node:async_hooks';
import * as R from '../src/shared/rotation.ts';
import {cleanTurnover} from '../src/shared/volume.ts';
import type {MarketData, RawSeries, RawTurnovers} from '../src/shared/types.ts';

const DAY = 86400000;

export const shDate = (ms: number) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const ticker = (code: string) => code.slice(2) + '.' + code.slice(0, 2).toUpperCase();

export function windowAt(now: number): {start: number; end: number} {
  // Exclude an unfinished trading day (China time).
  const end = Math.floor((now + 8 * 3600000 - 15 * 3600000) / DAY) * DAY - 8 * 3600000;
  return {start: end - 310 * DAY, end: Math.min(end + DAY - 1, now)};
}

export type GetJson = (url: string, headers: Record<string, string>, signal: AbortSignal) => Promise<any>;

// Only the local scheduled job installs a guard. Cache hits are free and each
// transport attempt (including the existing rate-limit retry) is charged once.
export const marketBudget = new AsyncLocalStorage<() => Promise<void>>();

const RETRY_DELAY_MS = 300;
const CALENDAR_PATH = 'a-share/calendar/trading-days';
const CALENDAR_TTL = 5 * 60 * 1000;
const CALENDAR_CACHE_MAX = 64;
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,64}$/;
const retryableLimits = new WeakSet<object>();

function isPerSecondLimited(body: any): boolean {
  return body?.code === 4001 && body.message === 'rate_limited';
}

function requestIdSuffix(body: any, key: string): string {
  const id = body?.request_id;
  return typeof id === 'string' && REQUEST_ID.test(id) && !id.includes(key) ? '（request_id: ' + id + '）' : '';
}

function limitError(body: any, key: string, retried = false): Error {
  const perSecond = isPerSecondLimited(body);
  const message = body?.message === 'daily_limited'
    ? '今日行情调用额度已用完，请明天再试。'
    : perSecond && retried
      ? '行情请求过于频繁，触发秒级限流，请稍后再试。'
      : '行情请求已被限流，请稍后再试。';
  const error = Object.assign(Error(message + requestIdSuffix(body, key)), {fuyaoCode: 4001});
  if (perSecond) retryableLimits.add(error);
  return error;
}

function isRetryableLimit(error: unknown): boolean {
  return typeof error === 'object' && error !== null && retryableLimits.has(error);
}

function waitRetry(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout>;
    function finish(ready: boolean) {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(ready);
    }
    function onAbort() { finish(false); }
    timer = setTimeout(() => finish(true), RETRY_DELAY_MS);
    signal.addEventListener('abort', onAbort, {once: true});
  });
}

interface CalendarEntry {
  expires: number;
  data: any;
}

const calendarCaches = new WeakMap<GetJson, Map<string, CalendarEntry>>();

function calendarKey(key: string, params: Record<string, string>): string {
  const entries = Object.keys(params).sort().map(name => [name, params[name]]);
  return JSON.stringify([createHash('sha256').update(key).digest('hex'), entries, shDate(windowAt(Date.now()).end)]);
}

function readCalendar(get: GetJson, key: string): any {
  const store = calendarCaches.get(get);
  const entry = store?.get(key);
  if (!store || !entry) return undefined;
  if (entry.expires <= Date.now()) {
    store.delete(key);
    return undefined;
  }
  store.delete(key);
  store.set(key, entry);
  return structuredClone(entry.data);
}

function writeCalendar(get: GetJson, key: string, data: any) {
  let store = calendarCaches.get(get);
  if (!store) {
    store = new Map();
    calendarCaches.set(get, store);
  }
  const now = Date.now();
  for (const [k, entry] of store) if (entry.expires <= now) store.delete(k);
  if (store.has(key)) store.delete(key);
  while (store.size >= CALENDAR_CACHE_MAX) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
  store.set(key, {expires: now + CALENDAR_TTL, data: structuredClone(data)});
}

function completeCalendar(data: any): boolean {
  if (!Array.isArray(data?.item) || !data.item.length) return false;
  try {
    return parseTradingDates(data).length === data.item.length;
  } catch {
    return false;
  }
}

function connectionError(error: any): Error {
  const code = error?.cause?.code || error?.code;
  if (error?.name === 'TimeoutError' || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code))
    return Error('行情请求超时，请检查网络及代理设置。');
  if (['ENOTFOUND', 'EAI_AGAIN'].includes(code))
    return Error('无法解析行情服务或代理的域名，请检查 DNS 和代理设置。');
  if (code === 'ECONNREFUSED')
    return Error('行情服务或代理拒绝连接，请检查代理是否启动、端口是否正确。');
  return Error('无法连接行情服务，请检查网络和代理设置。');
}

async function request(url: string, headers: Record<string, string>, signal: AbortSignal): Promise<any> {
  const response = await fetch(url, {headers, signal, redirect: 'error'})
    .catch((error: unknown) => { throw connectionError(error); });
  if (response.status === 429) throw limitError(await response.json().catch(() => null), headers['X-api-key'] ?? '');
  if (!response.ok) {
    await response.body?.cancel();
    throw Error('行情服务请求失败（HTTP ' + response.status + '）。');
  }
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) throw Error('行情服务未返回有效的 JSON，请检查网络和代理设置。');
    throw connectionError(error);
  }
}

type BarRow = [day: string, price: number, turnover?: unknown];

// Turnover comes from the same daily K bar as the close. Missing, NaN,
// negative or non-numeric values become null; zero is kept.
function normalize(rows: BarRow[], end: number):
  {prices: Record<string, number>; turnovers: Record<string, number | null>} {
  const prices: Record<string, number> = {}, turnovers: Record<string, number | null> = {};
  for (const [day, price, turnover] of rows) {
    if (!R.validDate(day) || !Number.isFinite(price) || price <= 0 || Object.hasOwn(prices, day))
      throw Error('行情中有异常日期、重复记录或无效价格。');
    if (day <= shDate(end)) {
      prices[day] = price;
      turnovers[day] = cleanTurnover(turnover);
    }
  }
  return {prices, turnovers};
}

export async function fuyaoData(key: string, path: string, params: Record<string, string>, kind: string,
  signal: AbortSignal, get: GetJson = request, options: {cache?: boolean} = {}): Promise<any> {
  if (!key) throw Error('未配置 FUYAO_API_KEY，请在项目目录的 .env 文件中填写后重启服务。');
  const cacheKey = path === CALENDAR_PATH && (options.cache ?? get === request)
    ? calendarKey(key, params) : undefined;
  if (cacheKey !== undefined) {
    const cached = readCalendar(get, cacheKey);
    if (cached !== undefined) return cached;
  }
  const query = new URLSearchParams(params).toString();
  const url = 'https://fuyao.aicubes.cn/api/' + path + (query ? '?' + query : '');
  for (let attempt = 0; ; attempt++) {
    let body: any;
    const reserve = marketBudget.getStore();
    if (reserve) await reserve();
    try {
      body = await get(url, {'X-api-key': key}, signal);
    } catch (error) {
      if (attempt === 0 && isRetryableLimit(error) && await waitRetry(signal)) continue;
      throw error;
    }
    if (!Number.isInteger(body?.code)) throw Error('同花顺' + kind + '响应格式异常。');
    if (body.code === 4001) {
      if (attempt === 0 && isPerSecondLimited(body)) {
        if (await waitRetry(signal)) continue;
        throw limitError(body, key, true);
      }
      throw limitError(body, key, attempt > 0);
    }
    if (body.code !== 0) {
      const reason: Record<number, string> = {
        1001: '缺少参数', 1002: '参数格式错误', 1003: '参数越界', 1004: '参数冲突',
        2001: '密钥无效，请检查 FUYAO_API_KEY', 2003: '缺少行情权限',
        3001: '未找到对应标的', 3002: '行情尚未就绪', 3004: '不支持该标的类型',
        5001: '服务内部错误', 5002: '上游服务超时', 5003: '上游数据暂不可用'
      };
      const error = Error('同花顺' + kind + '取数失败（' + body.code + '），' +
        (reason[body.code] || '请检查服务状态') + '。' + requestIdSuffix(body, key));
      (error as Error & {fuyaoCode?: number}).fuyaoCode = body.code;
      throw error;
    }
    if (cacheKey !== undefined && completeCalendar(body.data))
      writeCalendar(get, cacheKey, body.data);
    return body.data;
  }
}

export async function fuyao(key: string, get: GetJson = request, now: number = Date.now(),
  options: {baseOnly?: boolean; sectorNames?: Record<string, string>; calendar?: string[]} = {}): Promise<MarketData> {
  if (!key) throw Error('未配置 FUYAO_API_KEY，请在项目目录的 .env 文件中填写后重启服务。');
  const series: RawSeries = {}, turnoverSeries: RawTurnovers = {}, {start, end} = windowAt(now);
  const {sectorNames, calendar} = options;
  const signal = AbortSignal.timeout(sectorNames ? 55000 : 25000);
  const groups: [string, string[]][] = sectorNames
    ? [['a-share-index/prices', [...(options.baseOnly ? [R.baseCode] : Object.keys(R.indices)), ...Object.keys(sectorNames)]]]
    : [
    ['a-share-index/prices', Object.keys(R.indices)],
    ['fund/market', Object.keys(R.sectors)]
  ];
  for (const [path, codes] of groups) {
    for (let offset = 0; offset < codes.length; offset += 10) {
      const batch = codes.slice(offset, offset + 10);
      const params = new URLSearchParams({interval: '1d', start: String(start), end: String(end), thscodes: batch.map(ticker).join(',')});
      const kind = path === 'fund/market' ? 'ETF' : '指数';
      const result = await fuyaoData(key, path + '/historical-batch', Object.fromEntries(params), kind, signal, get);
      if (!Array.isArray(result?.item) || (result.interval !== undefined && result.interval !== '1d'))
        throw Error('同花顺' + kind + '日线格式异常。');
      for (const code of batch) {
        const group = result.item.find((g: any) => g?.thscode === ticker(code));
        if (!Array.isArray(group?.item) || !group.item.length) {
          if (sectorNames?.[code] && (!group || Array.isArray(group.item))) {
            series[code] = {};
            turnoverSeries[code] = {};
            continue;
          }
          throw Error((R.names[code] ?? '行业指数') + '（' + ticker(code) + '）缺少日线，未替换当前数据。');
        }
        const parsed = normalize(group.item.map((bar: any) => {
          if (!Number.isSafeInteger(bar?.date_ms) || bar.date_ms < start || bar.date_ms > end)
            throw Error('日线时间无效或超出请求范围。');
          return [shDate(bar.date_ms), bar.close_price, bar.turnover] as BarRow;
        }), end);
        series[code] = parsed.prices;
        turnoverSeries[code] = parsed.turnovers;
      }
    }
  }
  const data = R.align(series, calendar, sectorNames, turnoverSeries);
  if (sectorNames && !Object.keys(sectorNames).some(c => Object.keys(series[c]).length))
    throw Error('行业指数尚无可用日线，未替换当前数据。');
  return data;
}

export async function daily(key: string, industry: boolean | Record<string, string>, get: GetJson = request, now = Date.now()): Promise<MarketData> {
  const signal = AbortSignal.timeout(12000);
  const {start, end} = windowAt(now);
  const compact = (time: number) => shDate(time).replaceAll('-', '');
  let calendar: string[] | undefined;
  try {
    const days = await fuyaoData(key, 'a-share/calendar/trading-days',
      {start_date: compact(start), end_date: compact(end)}, '交易日历', signal, get);
    const dates = parseTradingDates(days).filter(day => day >= shDate(start) && day <= shDate(end));
    if (dates.length >= 41) calendar = dates;
  } catch (e) {
    if (![2003, 3002, 5002, 5003].includes((e as {fuyaoCode: number}).fuyaoCode)) throw e;
  }
  let sectorNames = typeof industry === 'object' ? industry : undefined;
  if (industry === true) {
    const catalog = await fuyaoData(key, 'a-share-index/catalog/ths-index-list',
      {tag: 'industry'}, '行业目录', signal, get);
    if (!Array.isArray(catalog?.item)) throw Error('行业指数目录格式异常。');
    sectorNames = {};
    for (const row of catalog.item) {
      if (!/^\d{6}\.TI$/.test(row?.thscode) || typeof row.name !== 'string' || !row.name.trim())
        throw Error('行业指数代码或名称格式异常。');
      sectorNames['ti' + row.thscode.slice(0, 6)] = row.name.trim();
    }
    if (!Object.keys(sectorNames).length) throw Error('行业指数目录为空。');
  }
  const data = await fuyao(key, get, now, {sectorNames, calendar, baseOnly: typeof industry === 'object'});
  return {...data, expectedDate: calendar?.at(-1), calendarVerified: !!calendar};
}

export function parseTradingDates(data: any): string[] {
  if (!Array.isArray(data?.item)) return [];
  const dates = new Set<string>();
  for (const row of data.item) {
    const date = String(row?.date).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    if (!R.validDate(date) || (row.date_ms != null &&
        (!Number.isSafeInteger(row.date_ms) || shDate(row.date_ms) !== date)))
      throw Error('交易日历日期无效或与时间戳不一致。');
    dates.add(date);
  }
  return [...dates].sort();
}

export async function tencent(get: GetJson = request, now: number = Date.now()): Promise<MarketData> {
  const series: RawSeries = {}, queue = [...R.symbols], {end} = windowAt(now);
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(24000)]);
  async function worker() {
    while (queue.length && !signal.aborted) {
      const c = queue.shift()!;
      const url = 'https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=' + c + ',day,,,210,qfq';
      const body = await get(url, {'Accept': 'application/json'}, signal);
      const group = body.data?.[c];
      const rows = group?.qfqday?.length ? group.qfqday : group?.day;
      if (!rows?.length) throw Error(R.names[c] + ' 暂无日线，未替换当前数据。');
      // Tencent daily lines carry no turnover; leave it unavailable instead of guessing.
      series[c] = normalize(rows.map((r: any[]) => [r[0], Number(r[2])] as BarRow), end).prices;
    }
  }
  try { await Promise.all(Array.from({length: 4}, worker)); }
  finally { controller.abort(); }
  return R.align(series);
}
