import type {RadarPayload, SectorRef} from './radar.ts';
import type {ThemeCluster} from './theme-clusters.ts';
import type {IndustryDetail} from './industry.ts';
import type {MarketData, Snapshot} from './types.ts';
import {baseCode, groups} from './rotation.ts';
import {amountChange} from './volume.ts';
import {spread} from './style-math.ts';

export type ThemeStage = '启动' | '扩散' | '分歧' | '衰退';
export interface ThemeSample {
  date: string;
  incomplete?: boolean;
  up: number;
  broken: number;
  first: number;
  peak: number | null;
  sealRate: number | null;
  excess: number | null;
  amount: number | null;
  breadth: {up: number; valid: number; total: number} | null;
}
export interface ThemeDay extends ThemeSample {
  stage: ThemeStage | null;
  reason: string;
  counter: string[];
}
export interface RelatedIndustry {
  code: string;
  name: string;
  shared: number;
  rotation: {from: string; to: string; streak: number; excess: number; amount: number | null} | null;
}
export interface ThemeTrack {
  group: ThemeCluster;
  days: (ThemeDay | null)[];
  industries: RelatedIndustry[];
}
export interface ThemeReview {
  dates: string[];
  tracks: ThemeTrack[];
  broad: SectorRef[];
  stocks: Record<string, {name: string; level: number | null}>;
  groupCount: number;
}

export function stockIndex(data: RadarPayload): ThemeReview['stocks'] {
  return Object.fromEntries([...data.up.map(s => [s.thscode, {name:s.name, level:s.continue_day_cnt}]),
    ...data.broken.map(s => [s.thscode, {name:s.name, level:null}])]);
}

// Always track the same original concept code. Re-grouping today's peers must
// never inflate the earlier day's sample or change its stage.
export function themeSample(radar: RadarPayload, code: string, prices: MarketData | null,
  members: IndustryDetail | null): ThemeSample | null {
  const row = radar.rows.find(r => r.kind === 'cn_concept' && r.code === code);
  if (!row) return null;
  const date = radar.date, up = new Set(row.up), broken = new Set(row.broken);
  const stocks = radar.up.filter(s => up.has(s.thscode));
  if (stocks.length !== up.size || stocks.some(s => !Number.isSafeInteger(s.continue_day_cnt) || s.continue_day_cnt < 1) ||
    radar.broken.filter(s => broken.has(s.thscode)).length !== broken.size || stocks.some(s => broken.has(s.thscode))) return null;
  const t = prices?.dates.indexOf(date) ?? -1;
  const breadth = members?.verified && (!members.code || members.code === code) && members.date === date && members.total > 0 &&
    members.total <= members.members.length && members.up >= 0 && members.up <= members.total
    ? {up: members.up, valid: members.total, total: members.members.length} : null;
  return {date, incomplete:radar.unmatched.cn_concept > 0, up:up.size, broken:broken.size, first:stocks.filter(s => s.continue_day_cnt === 1).length,
    peak:stocks.length ? Math.max(...stocks.map(s => s.continue_day_cnt)) : null,
    sealRate:up.size + broken.size ? up.size / (up.size + broken.size) : null,
    excess:prices?.calendarVerified ? spread(prices, code, baseCode, t, 5) : null,
    amount:prices?.calendarVerified ? amountChange(prices.turnovers?.[code], t) : null, breadth};
}

/** Below five valid members or two-thirds coverage we show counts only. */
export function usableBreadth(b: ThemeSample['breadth']) {
  return b && b.valid >= 5 && b.valid * 3 >= b.total * 2 ? b.up / b.valid : null;
}

export function assessTheme(s: ThemeSample, prev: ThemeSample | null): ThemeDay {
  const {up, first, sealRate, excess, amount} = s;
  const breadth = usableBreadth(s.breadth);
  const counter: string[] = [];
  const result = (stage: ThemeStage | null, reason: string): ThemeDay => ({...s, stage, reason, counter});
  if (!prev || prev.date >= s.date) return result(null, '缺少相邻前一交易日的同概念记录，无法判断演变。');
  if (s.incomplete || prev.incomplete) return result(null, '相邻两日中有个股缺少概念归属，仅展示已匹配样本。');
  if (sealRate === null) return result(null, '缺少触板样本。');
  const delta = up - prev.up;
  const priceStrong = excess != null && amount != null && excess > 0 && amount > 0;
  const priceWeak = excess != null && amount != null && excess < 0 && amount < 0;
  const broad = breadth != null && breadth >= .5;
  const narrow = breadth != null && breadth < .5;
  const support = priceStrong || broad;
  const weak = priceWeak || narrow;
  if (delta > 0 && narrow) counter.push('涨停增加，但上涨成分不足一半');
  if (delta < 0 && broad) counter.push('涨停减少，但至少一半成分上涨');
  if (delta < 0 && priceStrong) counter.push('涨停减少，但五日超额和成交额变化仍为正');
  if (delta > 0 && priceWeak) counter.push('涨停增加，但五日超额和成交额变化均为负');
  const move = '涨停 ' + prev.up + ' → ' + up + ' 家';
  const confirmation = priceStrong ? '五日超额和成交额变化均为正' : '至少一半有效成分上涨';
  const ladderFell = up === 0 || (prev.peak != null && s.peak != null && s.peak < prev.peak);
  if (prev.up >= 2 && delta < 0 && (up * 2 <= prev.up || delta <= -2) && ladderFell && (weak || sealRate < .5))
    return result('衰退', move + '，连板高度回落或已无封板，' +
      (sealRate < .5 ? '封板率低于一半。' : narrow ? '上涨成分不足一半。' : '五日超额和成交额变化均为负。'));
  if (up >= 2 && delta > 0 && first > 0 && sealRate >= .6 && support && !weak) {
    if (prev.up <= 1) return result('启动', move + '，出现首板且封板率至少六成，' + confirmation + '。');
    if (up > first) return result('扩散', move + '，首板与连板并存且封板率至少六成，' + confirmation + '。');
  }
  if (Math.max(prev.up, up) >= 2 && (counter.length || (s.broken > 0 && sealRate < .6) ||
      (support && weak) || (delta < 0 && !ladderFell)))
    return result('分歧', move + '，' + (s.broken > 0 && sealRate < .6 ? '封板率不足六成。' :
      delta < 0 && !ladderFell ? '最高板仍在维持。' : '涨停结构、量价或成分表现方向不一。'));
  return result(null, move + '，' + (!support && !weak ? '缺少方向明确的量价或成分信号。' : '尚未匹配阶段条件。'));
}

// Rank by common stocks in the touched pool. Industry values are for their
// own indices, never a weighted or synthetic return of the concept group.
export function relatedIndustries(group: ThemeCluster, data: RadarPayload, rotation?: Snapshot): RelatedIndustry[] {
  const codes = new Set([...group.up, ...group.broken]);
  return data.rows.filter(r => r.kind === 'industry').map(r => ({
    code:r.code, name:r.name, shared:[...new Set([...r.up,...r.broken])].filter(c => codes.has(c)).length
  })).filter(r => r.shared).sort((a,b) => b.shared - a.shared || a.code.localeCompare(b.code)).slice(0,3)
    .map(r => {
      const row = rotation?.date === data.date ? rotation.rows.find(item => item.code === r.code) : undefined;
      return {...r, rotation:row ? {from:groups[row.prev.q], to:groups[row.q], streak:row.streak,
        excess:row.y, amount:row.amountChange} : null};
    });
}
