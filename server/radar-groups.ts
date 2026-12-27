import {fuyaoData} from './providers.ts';
import type {GetJson} from './providers.ts';
import {validDate} from '../src/shared/rotation.ts';
import type {LimitBreakStock, LimitUpStock} from '../src/shared/limit-pools.ts';
import type {RadarPayload, SectorKind, SectorRef, SectorRow} from '../src/shared/radar.ts';

const PATH = 'a-share-index/constituents/ths-index-list-by-stock';
const KIND = '个股板块归属';
const BATCH_SIZE = 100;
const SECTOR_KINDS: readonly SectorKind[] = ['industry', 'cn_concept'];
const INDEX_CODE = /^\d{6}\.TI$/;

function fail(detail: string): Error {
  return Error('同花顺' + KIND + detail);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sectorKey(kind: SectorKind, code: string): string {
  return kind + ':' + code;
}

function poolCodes(stocks: {thscode: string}[], label: string): Set<string> {
  const codes = new Set<string>();
  for (const stock of stocks) {
    if (codes.has(stock.thscode)) throw Error(label + '个股代码重复。');
    codes.add(stock.thscode);
  }
  return codes;
}

/** Validate one batch response and map every requested stock to its sectors (possibly empty). */
function parseGroup(data: unknown, requested: Set<string>): Map<string, SectorRef[]> {
  if (!isRecord(data) || !Array.isArray(data.item)) throw fail('响应格式异常。');
  const result = new Map<string, SectorRef[]>();

  for (const raw of data.item) {
    if (!isRecord(raw)) throw fail('响应格式异常。');
    const stockCode = raw.thscode;
    if (typeof stockCode !== 'string' || !stockCode)
      throw fail('响应格式异常：个股代码缺失或无效。');
    if (!requested.has(stockCode)) throw fail('响应格式异常：返回了未请求的股票 ' + stockCode + '。');
    if (result.has(stockCode)) throw fail('响应格式异常：个股 ' + stockCode + ' 分组重复。');

    const indexList = raw.index_list;
    if (!Array.isArray(indexList))
      throw fail('响应格式异常：个股 ' + stockCode + ' 缺少 index_list 数组。');

    const sectors: SectorRef[] = [];
    const seen = new Map<string, SectorRef>();
    for (const entry of indexList) {
      if (!isRecord(entry)) throw fail('响应格式异常：板块条目无效。');
      const type = entry.type;
      if (typeof type !== 'string') throw fail('响应格式异常：板块类型缺失或无效。');
      if (type !== 'industry' && type !== 'cn_concept') continue;

      const code = entry.thscode, name = entry.name;
      if (typeof code !== 'string' || !INDEX_CODE.test(code))
        throw fail('响应格式异常：板块代码无效。');
      if (typeof name !== 'string' || !name.trim())
        throw fail('响应格式异常：板块名称缺失或无效。');

      const ref: SectorRef = {code: 'ti' + code.slice(0, 6), name: name.trim(), kind: type};
      const key = sectorKey(type, ref.code);
      const existing = seen.get(key);
      if (existing) {
        if (existing.name !== ref.name)
          throw fail('响应格式异常：个股 ' + stockCode + ' 的板块归属冲突。');
        continue;
      }
      seen.set(key, ref);
      sectors.push(ref);
    }
    result.set(stockCode, sectors);
  }

  for (const code of requested) {
    if (!result.has(code)) throw fail('响应格式异常：缺少个股 ' + code + ' 的板块分组。');
  }
  return result;
}

function peakOf(codes: string[], byCode: Map<string, LimitUpStock>): number | null {
  let peak: number | null = null;
  for (const code of codes) {
    const value = byCode.get(code)?.continue_day_cnt;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 &&
        (peak === null || value > peak))
      peak = value;
  }
  return peak;
}

/**
 * Load THS sector membership for today's limit-up / limit-break pools and yesterday's
 * limit-up pool, then aggregate the current sessions' sectors with same-mapping delta.
 */
export async function loadGroups(key: string, date: string, up: LimitUpStock[],
  broken: LimitBreakStock[], prior: {date: string; up: LimitUpStock[]} | null,
  get?: GetJson): Promise<RadarPayload> {
  if (!validDate(date)) throw Error('日期无效，请使用 YYYY-MM-DD。');
  const upCodes = poolCodes(up, '涨停池');
  const brokenCodes = poolCodes(broken, '炸板池');
  for (const code of upCodes) {
    if (brokenCodes.has(code)) throw Error('个股同时出现在涨停池和炸板池，存在跨池冲突。');
  }
  if (prior && (!validDate(prior.date) || prior.date >= date)) throw Error('上一交易日日期无效。');
  if (prior) poolCodes(prior.up, '昨日涨停池');

  const codes = [...new Set([...upCodes, ...brokenCodes, ...(prior?.up.map(s => s.thscode) ?? [])])];

  const sectorsByCode = new Map<string, SectorRef[]>();
  if (codes.length) {
    const signal = AbortSignal.timeout(25000);
    for (let offset = 0; offset < codes.length; offset += BATCH_SIZE) {
      const batch = codes.slice(offset, offset + BATCH_SIZE);
      const data = await fuyaoData(key, PATH, {thscode: batch.join(',')}, KIND, signal, get);
      const parsed = parseGroup(data, new Set(batch));
      for (const [code, sectors] of parsed) sectorsByCode.set(code, sectors);
    }
  }

  const unmatched: Record<SectorKind, number> = {industry: 0, cn_concept: 0};
  const countUnmatched = (stock: {thscode: string}) => {
    const kinds = new Set((sectorsByCode.get(stock.thscode) ?? []).map(sector => sector.kind));
    for (const kind of SECTOR_KINDS) if (!kinds.has(kind)) unmatched[kind]++;
  };
  for (const stock of up) countUnmatched(stock);
  for (const stock of broken) countUnmatched(stock);

  type Accumulator = {ref: SectorRef; up: string[]; broken: string[]};
  const rows = new Map<string, Accumulator>();
  const addMembership = (code: string, sector: SectorRef, side: 'up' | 'broken') => {
    const key = sectorKey(sector.kind, sector.code);
    let row = rows.get(key);
    if (!row) {
      row = {ref: sector, up: [], broken: []};
      rows.set(key, row);
    }
    if (row.ref.name !== sector.name) throw fail('同一板块代码对应多个名称。');
    if (side === 'up') row.up.push(code);
    else row.broken.push(code);
  };
  for (const stock of up)
    for (const sector of sectorsByCode.get(stock.thscode) ?? []) addMembership(stock.thscode, sector, 'up');
  for (const stock of broken)
    for (const sector of sectorsByCode.get(stock.thscode) ?? []) addMembership(stock.thscode, sector, 'broken');

  const previousCounts = new Map<string, number>();
  if (prior) {
    for (const stock of prior.up) {
      const keys = new Set((sectorsByCode.get(stock.thscode) ?? [])
        .map(sector => sectorKey(sector.kind, sector.code)));
      for (const key of keys) previousCounts.set(key, (previousCounts.get(key) ?? 0) + 1);
    }
  }

  const upByCode = new Map(up.map(stock => [stock.thscode, stock]));
  const output: SectorRow[] = [];
  for (const [key, row] of rows) {
    const total = row.up.length + row.broken.length;
    output.push({
      ...row.ref,
      up: row.up,
      broken: row.broken,
      peak: peakOf(row.up, upByCode),
      sealRate: total ? row.up.length / total : null,
      delta: prior ? row.up.length - (previousCounts.get(key) ?? 0) : null
    });
  }

  return {
    date,
    previous: prior ? prior.date : null,
    up,
    broken,
    rows: output,
    unmatched,
    warnings: []
  };
}
