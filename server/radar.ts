import {boards} from '../src/shared/sentiment-stats.ts';
import type {LimitPoolPayload, LimitUpStock} from '../src/shared/limit-pools.ts';
import type {SectorRef} from '../src/shared/radar.ts';
import {fuyaoData, parseTradingDates, shDate, windowAt, type GetJson} from './providers.ts';
import {loadGroups} from './radar-groups.ts';

type Pool = (date: string, kind: 'up' | 'break') => Promise<LimitPoolPayload>;

export async function radar(key: string, pool: Pool, get?: GetJson, now = Date.now()) {
  const signal = AbortSignal.timeout(20000);
  const stats = boards(await fuyaoData(key, 'a-share/special-data/limit-up-statistics', {}, '涨停统计', signal, get));
  const {date} = stats;
  if (date > shDate(now) || date > shDate(stats.timestamp)) throw Error('涨停统计交易日异常。');
  const start = shDate(now - 40 * 86400000);
  const calendar = await fuyaoData(key, 'a-share/calendar/trading-days',
    {start_date: start.replaceAll('-', ''), end_date: shDate(now).replaceAll('-', '')}, '交易日历', signal, get);
  const dates = parseTradingDates(calendar).filter(d => d >= start && d <= shDate(now));
  const at = dates.indexOf(date);
  if (at < 0) throw Error('无法从交易日历核实涨停统计日期。');
  const up = await pool(date, 'up');
  const broken = await pool(date, 'break');
  if (up.kind !== 'up' || broken.kind !== 'break' || up.date !== date || broken.date !== date)
    throw Error('涨停或炸板池与统计日期不一致。');
  const warnings: string[] = [];
  // The two live pools are fetched (or cached) separately, so a stock can move
  // between them in between; keep it only in the pool with the newer timestamp.
  const upCodes = new Set(up.items.map(s => s.thscode));
  const overlap = new Set(broken.items.filter(s => upCodes.has(s.thscode)).map(s => s.thscode));
  if (overlap.size) warnings.push('涨停池与炸板池有 ' + overlap.size + ' 只重复个股，已按较新的股票池归类。');
  const upItems = up.timestamp > broken.timestamp ? up.items : up.items.filter(s => !overlap.has(s.thscode));
  const brokenItems = up.timestamp > broken.timestamp ? broken.items.filter(s => !overlap.has(s.thscode)) : broken.items;
  if (date === shDate(now) && now < Date.parse(date + 'T09:25:00+08:00'))
    warnings.push('盘前个股池可能沿用上一交易日的数据，暂不据此判断今日主线。');
  if (date !== dates.at(-1)) warnings.push('最新涨停统计仍为 ' + date + '，未混入其他交易日的行情。');
  if (stats.sealed !== up.total || stats.opened !== broken.total)
    warnings.push('同花顺涨停统计与个股池家数不同，本页按个股池计算。');
  let prior: {date: string; up: LimitUpStock[]} | null = null;
  if (at > 0) {
    try {
      const previous = await pool(dates[at - 1], 'up');
      if (previous.kind === 'up' && previous.date === dates[at - 1])
        prior = {date: previous.date, up: previous.items};
    } catch (error) {
      if ([2001, 4001].includes((error as {fuyaoCode: number}).fuyaoCode)) throw error;
    }
  }
  if (!prior) warnings.push('上一交易日涨停池不可用，暂不计算热度变化。');
  const result = await loadGroups(key, date, upItems, brokenItems, prior, get);
  result.warnings.push(...warnings);
  const earliestPool = Math.min(up.earliestTimestamp ?? up.timestamp, broken.earliestTimestamp ?? broken.timestamp);
  return {...result, ready: [stats.timestamp, up.timestamp, broken.timestamp],
    ...(earliestPool < Math.min(up.timestamp, broken.timestamp) && {earliestPool}),
    dailyDate: date <= shDate(windowAt(now).end) ? date : dates[at - 1] ?? null};
}

export async function conceptCatalog(key: string, get?: GetJson): Promise<SectorRef[]> {
  const data = await fuyaoData(key, 'a-share-index/catalog/ths-index-list',
    {tag: 'cn_concept'}, '概念目录', AbortSignal.timeout(12000), get);
  if (!Array.isArray(data?.item) || !data.item.length) throw Error('概念目录为空。');
  const catalog = new Map<string, SectorRef>();
  for (const row of data.item) {
    if (!/^\d{6}\.TI$/.test(row?.thscode) || typeof row.name !== 'string' || !row.name.trim())
      throw Error('概念目录格式异常。');
    const code = 'ti' + row.thscode.slice(0, 6);
    if (catalog.has(code)) throw Error('概念目录代码重复。');
    catalog.set(code, {code, kind: 'cn_concept', name: row.name.trim()});
  }
  return [...catalog.values()];
}
