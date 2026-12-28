import {fuyaoData} from './providers.ts';
import type {GetJson} from './providers.ts';
import type {IndustryDetail, Member} from '../src/shared/industry.ts';
import type {MarketSnapshot} from '../src/shared/types.ts';

export interface Tape {
  market: MarketSnapshot;
  previous?: string;
  beforePrevious?: string;
  quotes: Map<string, Pick<Member, 'change' | 'turnover'>>;
}

export function makeTape(rows: Record<string, any>[], market: MarketSnapshot): Tape {
  const quotes: Tape['quotes'] = new Map();
  for (const row of rows) {
    const traded = Number.isFinite(row.volume) && row.volume > 0;
    quotes.set(row.thscode, {
      change: traded && Number.isFinite(row.price_change_ratio_pct) ? row.price_change_ratio_pct : null,
      turnover: row.volume === 0 ? 0 : traded && Number.isFinite(row.turnover) && row.turnover >= 0 ? row.turnover : null
    });
  }
  return {market, quotes};
}

export async function industryDetail(key: string, code: string, tape: () => Promise<Tape>,
  get?: GetJson): Promise<IndustryDetail> {
  if (!/^ti\d{6}$/.test(code)) throw Error('行业指数代码无效。');
  const result = await fuyaoData(key, 'a-share-index/constituents/ths-stock-list',
    {thscode: code.slice(2) + '.TI'}, '行业成分', AbortSignal.timeout(12000), get);
  if (!Array.isArray(result?.item) || !result.item.length) throw Error('该指数当前没有可用成分。');
  const names = new Map<string, string>();
  for (const item of result.item) {
    if (!/^\d{6}\.(SH|SZ|BJ)$/.test(item?.thscode) || typeof item?.name !== 'string' || names.has(item.thscode))
      throw Error('成分股代码缺失或重复。');
    names.set(item.thscode, item.name);
  }
  const {market, quotes} = await tape();
  const members = Array.from(names, ([code, name]) => ({
    code, name, ...(quotes.get(code) ?? {change: null, turnover: null})
  })).sort((a, b) => (b.turnover ?? -1) - (a.turnover ?? -1));
  const changes = members.flatMap(m => m.change == null ? [] : [m.change]).sort((a,b) => a - b);
  const total = changes.length;
  const mid = Math.floor(total / 2);
  const amount = members.every(m => m.turnover !== null)
    ? members.reduce((sum, m) => sum + m.turnover!, 0) : 0;
  return {
    code, date: market.date, timestamp: market.timestamp, verified: market.calendarVerified === true, members,
    earliestTimestamp: market.earliestTimestamp, latestTimestamp: market.latestTimestamp,
    total, up: changes.filter(v => v > 0).length,
    median: total ? (changes[mid] + changes[Math.floor((total - 1) / 2)]) / 2 : null,
    concentration: amount ? members.slice(0, 5).reduce((sum, m) => sum + m.turnover!, 0) / amount : null,
    marketShare: market.calendarVerified && market.turnover && amount <= market.turnover &&
      members.every(m => m.turnover !== null) ? amount / market.turnover : null
  };
}
