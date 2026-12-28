import type {Evidence} from '../src/shared/brief.ts';
import type {RadarPayload} from '../src/shared/radar.ts';
import type {MarketData, Snapshot} from '../src/shared/types.ts';
import type {IndustryDetail} from '../src/shared/industry.ts';
import {themeClusters, type ThemeCluster} from '../src/shared/theme-clusters.ts';
import {assessTheme, relatedIndustries, stockIndex, themeSample, usableBreadth,
  type ThemeReview, type ThemeSample, type ThemeTrack} from '../src/shared/theme-life.ts';
import {closedMembers, closedRadar} from './close-store.ts';
import {shDate} from './providers.ts';

type OptionalRead = <T>(source: string, params?: Record<string, string>) => Promise<T | null>;

// Give a merged group and a cooling concept room even when the leaders are all single concepts.
function candidates(groups: ThemeCluster[], previous?: RadarPayload | null) {
  const picks = groups.filter(g => g.up.length).slice(0,4);
  const merged = groups.find(g => g.concepts.length > 1 && !picks.includes(g));
  if (merged) picks.push(merged);
  const prior = new Map(previous?.rows.filter(r => r.kind === 'cn_concept').map(r => [r.code, r.up.length]));
  let drop = 0, cooling: ThemeCluster | undefined;
  for (const group of groups) {
    const count = prior.get(group.anchor.code);
    if (count == null || count < 2 || picks.includes(group)) continue;
    if (count - group.anchor.up.length > drop) {
      drop = count - group.anchor.up.length;
      cooling = group;
    }
  }
  if (cooling) picks.push(cooling);
  return picks;
}

export async function reviewThemes(radar: RadarPayload, calendar: string[], rotation: Snapshot | undefined,
  read: OptionalRead, clock: () => number, warnings: string[]): Promise<ThemeReview> {
  const {groups, broad} = themeClusters(radar.rows);
  // Five visible sessions and one immediately preceding session for the first comparison.
  const end = calendar.indexOf(radar.date) + 1;
  if (!end) throw Error('收盘雷达日期不在研判交易日历内。');
  const dates = calendar.slice(Math.max(0, end - 6), end);
  const history = await Promise.all(dates.map(async date => {
    if (date === radar.date) return radar;
    const saved = await read<RadarPayload>('saved/radar', {date});
    return closedRadar(saved, date, clock()) ? saved : null;
  }));
  const picks = candidates(groups, history.at(-2));
  const codes = picks.map(g => g.anchor.code).sort();
  const data = codes.length ? await read<MarketData>('close/themes', {codes: codes.join(',')}) : null;
  const axis = calendar.slice(Math.max(0, end - 15), end);
  const prices = data?.calendarVerified && data.expectedDate === radar.date &&
    axis.every((date,i) => data.dates.at(i - axis.length) === date) ? data : null;
  const tracks: ThemeTrack[] = [];
  const memberDeadline = clock() + 25000;
  for (const group of picks) {
    const code = group.anchor.code;
    const samples: (ThemeSample | null)[] = [];
    for (const [i, day] of history.entries()) {
      if (!day) { samples.push(null); continue; }
      const date = dates[i];
      let members = await read<IndustryDetail>('saved/members', {code, date});
      if (date === radar.date && date === shDate(clock()) && !closedMembers(members, date, code, clock()) && clock() < memberDeadline)
        members = await read<IndustryDetail>('industry/detail', {code});
      samples.push(themeSample(day, code, prices, closedMembers(members, date, code, clock()) ? members : null));
    }
    const days = samples.map((s,i) => s ? assessTheme(s, samples[i-1] ?? null) : null).slice(-5);
    tracks.push({group, days, industries:relatedIndustries(group, radar, rotation)});
  }
  if (tracks.length) {
    if (!history.at(-2)) warnings.push('缺少前一交易日收盘雷达，保留名单与指标，暂不判断题材阶段。');
    if (tracks.some(t => t.days.at(-1)?.excess == null || t.days.at(-1)?.amount == null))
      warnings.push('部分核心概念的超额或成交额变化缺失。');
    if (tracks.some(t => usableBreadth(t.days.at(-1)?.breadth ?? null) === null))
      warnings.push('部分概念缺收盘成分存档或覆盖不足，未用这些广度判断阶段。');
  }
  const listed = new Set(picks.flatMap(g => [...g.up, ...g.broken]));
  const stocks = Object.fromEntries(Object.entries(stockIndex(radar)).filter(([code]) => listed.has(code))
    .sort(([a],[b]) => a.localeCompare(b)));
  return {dates:dates.slice(-5), groupCount:groups.length, tracks, stocks,
    broad:broad.map(({name,code,kind})=>({name,code,kind}))};
}

const number = (n: number | null, unit: string) => n == null ? '缺数据' : n.toFixed(2) + unit;
export function themeEvidence(review: ThemeReview): Evidence[] {
  return review.tracks.map(({group, days, industries}, i) => {
    const s = days.at(-1), industry = industries[0], r = industry?.rotation;
    const leaders = group.up.map(c => review.stocks[c]).filter(s => s?.level != null)
      .sort((a,b) => b.level! - a.level!).slice(0,2).map(s => s.name + ' ' + s.level + ' 板');
    const detail = [
      group.concepts.length + ' 个概念，组内去重涨停 ' + group.up.length + ' 家、炸板 ' + group.broken.length + ' 家',
      leaders.length ? '组内举例 ' + leaders.join('、') : null,
      s ? '核心概念首板 ' + s.first + ' 家、连板 ' + (s.up - s.first) + ' 家，最高 ' + (s.peak ?? '—') + ' 板' : null,
      s && '五日超额 ' + number(s.excess, ' 个百分点') + '，成交额环比 ' + number(s.amount, '%'),
      s?.breadth ? '成分上涨 ' + s.breadth.up + '/' + s.breadth.valid + '，共 ' + s.breadth.total + ' 只' +
        (usableBreadth(s.breadth) == null ? '（覆盖不足）' : '') : '缺成分广度',
      s?.reason, s?.counter.join('。'),
      industry && '关联行业 ' + industry.name + (r ? ' 对比五日前 ' + r.from + ' → ' + r.to : '，缺轮动数据')
    ].filter(Boolean).join(' · ');
    return {id:'T' + (i+1), area:'themes', label:group.anchor.name, value:'核心概念 · ' + (s?.stage ?? '暂无法判断'),
      detail, source:'按日雷达、概念日线与成分存档 · ' + review.dates.at(-1)};
  });
}
