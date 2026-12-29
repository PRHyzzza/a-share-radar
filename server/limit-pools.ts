import {fuyaoData} from './providers.ts';
import type {GetJson} from './providers.ts';
import {validDate} from '../src/shared/rotation.ts';
import {isPoolKind} from '../src/shared/limit-pools.ts';
import type {
  LimitBreakStock, LimitDownStock, LimitPoolPayload, LimitUpStock, PoolKind, PoolStock
} from '../src/shared/limit-pools.ts';

export type {LimitPoolPayload, PoolKind} from '../src/shared/limit-pools.ts';

const PAGE_SIZE = 200;
const MAX_PAGES = 50;

const paths: Record<PoolKind, string> = {
  up: 'a-share/special-data/limit-up-pool',
  break: 'a-share/special-data/limit-break-pool',
  down: 'a-share/special-data/limit-down-pool'
};

const labels: Record<PoolKind, string> = {up: '涨停池', break: '炸板池', down: '跌停池'};

type RawRow = Record<string, unknown>;

function fail(kind: PoolKind, detail: string): Error {
  return Error('同花顺' + labels[kind] + detail);
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

function isAmount(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

// Both pools can return null for an unavailable count. An explicit 0 is meaningful.
function isOpenCount(value: unknown): value is number | null {
  return value === null || (isInt(value) && value >= 0);
}

function isClock(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function pageInfo(data: unknown, page: number, kind: PoolKind): {timestamp: number; total: number; pages: number; items: unknown[]} {
  if (!data || typeof data !== 'object') throw fail(kind, '响应格式异常。');
  const d = data as Record<string, unknown>;
  const timestamp = d.timestamp, item = d.item, pagination = d.pagination;
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp <= 0 ||
      !Array.isArray(item) || !pagination || typeof pagination !== 'object')
    throw fail(kind, '响应格式异常。');
  const p = pagination as Record<string, unknown>;
  const {total, pages, size, page: current} = p;
  if (!isInt(total) || total < 0 || !isInt(pages) || pages < 0 ||
      !isInt(size) || size !== PAGE_SIZE || !isInt(current) || current !== page)
    throw fail(kind, '响应格式异常。');
  return {timestamp, total, pages, items: item};
}

function parseBase(raw: unknown, kind: PoolKind, seen: Set<string>): {row: RawRow; base: PoolStock} {
  if (!raw || typeof raw !== 'object') throw fail(kind, '个股数据格式异常。');
  const row = raw as RawRow;
  const {thscode, name, last_price, price_change_ratio_pct} = row;
  if (typeof thscode !== 'string' || !thscode.trim()) throw fail(kind, '个股缺少代码。');
  if (seen.has(thscode)) throw fail(kind, '分页个股代码重复，请重新同步。');
  if (typeof name !== 'string' || !name.trim()) throw fail(kind, '个股缺少名称。');
  if (typeof last_price !== 'number' || !Number.isFinite(last_price) || last_price <= 0)
    throw fail(kind, '个股最新价无效。');
  if (typeof price_change_ratio_pct !== 'number' || !Number.isFinite(price_change_ratio_pct))
    throw fail(kind, '个股涨跌幅无效。');
  return {row, base: {thscode, name, last_price, price_change_ratio_pct}};
}

function parseUp(row: RawRow, base: PoolStock, kind: PoolKind): LimitUpStock {
  const {limit_up_time, limit_up_reason, continue_day_text, continue_day_cnt, seal_money, open_times} = row;
  if (!isClock(limit_up_time)) throw fail(kind, '封板时间无效。');
  let reason: string | null;
  if (limit_up_reason === null) reason = null;
  else if (typeof limit_up_reason === 'string') reason = limit_up_reason;
  else throw fail(kind, '涨停原因缺失或无效。');
  if (typeof continue_day_text !== 'string' || !continue_day_text.trim())
    throw fail(kind, '连板描述无效。');
  if (!isInt(continue_day_cnt) || continue_day_cnt < 0) throw fail(kind, '连板天数无效。');
  if (!isAmount(seal_money)) throw fail(kind, '封单金额无效。');
  if (!isOpenCount(open_times)) throw fail(kind, '开板次数缺失或无效。');
  return {...base, limit_up_time, limit_up_reason: reason, continue_day_text, continue_day_cnt, seal_money, open_times};
}

function parseBreak(row: RawRow, base: PoolStock, kind: PoolKind): LimitBreakStock {
  const {open_times, turnover} = row;
  if (!isOpenCount(open_times)) throw fail(kind, '炸板次数无效。');
  if (!isAmount(turnover)) throw fail(kind, '成交额无效。');
  return {...base, open_times, turnover};
}

function parseDown(row: RawRow, base: PoolStock, kind: PoolKind): LimitDownStock {
  const {first_limit_time, last_limit_time} = row;
  if (!isClock(first_limit_time) || !isClock(last_limit_time)) throw fail(kind, '跌停时间无效。');
  return {...base, first_limit_time, last_limit_time};
}

/**
 * Load every page of one official pool for the given Shanghai business day.
 * Only the documented fields are kept; missing or malformed values fail instead of
 * being replaced with zeros.
 */
export async function loadLimitPool(key: string, date: string, kind: PoolKind, get?: GetJson): Promise<LimitPoolPayload> {
  if (!isPoolKind(kind)) throw Error('涨跌停类型无效。');
  if (!validDate(date)) throw Error('日期无效，请使用 YYYY-MM-DD。');
  const dateMs = Date.parse(date + 'T00:00:00+08:00');
  if (!Number.isSafeInteger(dateMs)) throw Error('日期无效，请使用 YYYY-MM-DD。');

  const label = labels[kind];
  const signal = AbortSignal.timeout(25000);
  const items: PoolStock[] = [];
  const seen = new Set<string>();
  let total = 0, pages = 1, timestamp = 0, earliest = Infinity;

  for (let page = 1; ; page++) {
    if (page > MAX_PAGES) throw fail(kind, '分页超过上限，未使用不完整数据。');
    const data = await fuyaoData(key, paths[kind], {
      date_ms: String(dateMs), page: String(page), size: String(PAGE_SIZE)
    }, label, signal, get);
    const info = pageInfo(data, page, kind);
    if (info.pages > MAX_PAGES) throw fail(kind, '分页超过上限，未使用不完整数据。');

    if (page === 1) {
      const expectedPages = Math.ceil(info.total / PAGE_SIZE);
      // An empty pool is normally reported as pages: 0, but tolerate pages: 1 with no rows.
      const emptyPages = info.total === 0 && (info.pages === 0 || info.pages === 1);
      if (info.pages !== expectedPages && !emptyPages)
        throw fail(kind, '分页信息不一致，未使用不完整数据。');
      total = info.total;
      pages = info.total === 0 ? 1 : info.pages;
    } else if (info.total !== total || info.pages !== pages) {
      throw fail(kind, '分页信息在翻页过程中发生变化，请重新同步。');
    }

    const expectedItems = Math.min(PAGE_SIZE, total - (page - 1) * PAGE_SIZE);
    if (info.items.length !== expectedItems)
      throw fail(kind, '分页数量与总数不一致，未使用不完整数据。');

    for (const raw of info.items) {
      const {row, base} = parseBase(raw, kind, seen);
      seen.add(base.thscode);
      if (kind === 'up') items.push(parseUp(row, base, kind));
      else if (kind === 'break') items.push(parseBreak(row, base, kind));
      else items.push(parseDown(row, base, kind));
    }
    timestamp = Math.max(timestamp, info.timestamp);
    earliest = Math.min(earliest, info.timestamp);
    if (page >= pages) break;
  }

  if (items.length !== total) throw fail(kind, '分页数量与总数不一致，未使用不完整数据。');

  const common = {date, timestamp, total, ...(earliest < timestamp && {earliestTimestamp:earliest})};
  if (kind === 'up') return {...common, kind, items: items as LimitUpStock[]};
  if (kind === 'break') return {...common, kind, items: items as LimitBreakStock[]};
  return {...common, kind, items: items as LimitDownStock[]};
}
