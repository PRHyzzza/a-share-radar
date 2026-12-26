import {fuyaoData, shDate} from './providers.ts';
import type {GetJson} from './providers.ts';
import type {Tape} from './industry.ts';
import type {LadderPayload} from '../src/shared/ladder.ts';
import type {FeedbackPayload, FeedbackStock} from '../src/shared/feedback.ts';
import type {LimitPoolPayload, PoolKind} from '../src/shared/limit-pools.ts';

interface Sources {
  tape: () => Promise<Tape>;
  pool: (date: string, kind: PoolKind) => Promise<LimitPoolPayload>;
  ladder: () => Promise<LadderPayload>;
}

async function auctions(key: string, codes: string[], date: string, get?: GetJson) {
  const values = new Map<string, number>();
  const signal = AbortSignal.timeout(16000);
  for (let start = 0; start < codes.length; start += 100) {
    const batch = codes.slice(start, start + 100);
    const data = await fuyaoData(key, 'a-share/auction/snapshot', {
      thscodes: batch.join(','), stage: 'final'
    }, '集合竞价', signal, get);
    if (!Number.isSafeInteger(data?.timestamp) || shDate(data.timestamp) !== date ||
        data.auction_phase !== 'final' || data.data_status !== 'ready' || !Array.isArray(data.item))
      throw Error('当日竞价终态尚未就绪。');
    const seen = new Set<string>();
    for (const row of data.item) {
      if (!batch.includes(row?.thscode) || seen.has(row.thscode)) throw Error('竞价快照代码不匹配或重复。');
      seen.add(row.thscode);
      if (Number.isFinite(row.auction_pct) && row.auction_volume !== 0)
        values.set(row.thscode, row.auction_pct);
    }
  }
  return values;
}

// Use the verified snapshot session, even over weekends. All groups refer to that
// same date. Individual unavailable sources leave gaps, never fabricated zeros.
export async function loadFeedback(key: string, date: string, sources: Sources,
  get?: GetJson, now = Date.now()): Promise<FeedbackPayload> {
  const {market, quotes, previous, beforePrevious} = await sources.tape();
  if (!market.calendarVerified || !previous || previous >= date)
    throw Error('无法核实上一交易日，请刷新行情后重试。');
  if (market.date !== date) throw Error('行情快照交易日已变化，请先刷新市场情绪。');
  if (market.timestamp < Date.parse(date + 'T09:25:00+08:00')) throw Error('当日开盘行情尚未就绪。');

  const warnings: string[] = [];
  async function optional<T>(label: string, read: () => Promise<T>): Promise<T | null> {
    try { return await read(); }
    catch (error) {
      const e = error as Error & {fuyaoCode?: number};
      if (e.fuyaoCode === 2001 || e.fuyaoCode === 4001) throw e;
      warnings.push(label + ' · ' + (/^[一-鿿]/.test(e.message) ? e.message : '暂不可用。'));
      return null;
    }
  }
  function pool<K extends PoolKind>(day: string, kind: K, label: string) {
    return optional(label, async () => {
      const data = await sources.pool(day, kind);
      if (data.kind !== kind || data.date !== day) throw Error('股票池类别或日期不一致。');
      return data as Extract<LimitPoolPayload, {kind: K}>;
    });
  }

  const up = await pool(previous, 'up', '昨日涨停');
  const open = await pool(previous, 'break', '昨日炸板');
  const failures = await optional('昨日断板', async () => {
    const {days} = await sources.ladder();
    const day = days.find(d => d.date === beforePrevious);
    if (!day || !days.some(d => d.date === previous)) throw Error('天梯未覆盖所需的相邻交易日。');
    if (day.stocks.some(s => s.next === null)) warnings.push('昨日断板仅计入已确认未续封的个股。');
    if (day.stocks.length && day.stocks.every(s => s.next === null)) return null;
    return day.stocks.filter(s => s.next === false);
  });
  if (!up && !open && !failures) throw Error(warnings.join(' '));
  const down = up?.items.length ? await pool(date, 'down', '今日跌停') : null;
  const downCodes = down ? new Set(down.items.map(s => s.thscode)) : null;
  // The auction endpoint has no date parameter. Never mix today's auction into a past snapshot.
  let auction: Map<string, number> | null = null;
  if (up?.items.length) {
    if (shDate(now) === date) {
      auction = await optional('竞价', () => auctions(key, up.items.map(s => s.thscode), date, get));
    } else warnings.push('竞价接口仅提供当天数据，本次不显示历史竞价。');
  }
  function stock(code: string, name: string, streak: number | null): FeedbackStock {
    return {code, name, streak, change: quotes.get(code)?.change ?? null,
      auction: auction?.get(code) ?? null, down: downCodes?.has(code) ?? null};
  }
  return {
    date, previous, timestamp: market.timestamp, warnings,
    sealed: up?.items.map(s => stock(s.thscode, s.name, s.continue_day_cnt)) ?? null,
    broken: open?.items.map(s => stock(s.thscode, s.name, null)) ?? null,
    failed: failures?.map(s => stock(s.code, s.name, null)) ?? null
  };
}
