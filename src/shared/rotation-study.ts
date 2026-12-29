import {baseCode, point, validDate} from './rotation.ts';
import {spread} from './style-math.ts';
import type {MarketData, Span} from './types.ts';

export interface RotationStudy {
  start: string;
  end: string;
  skipped: number;
  events: {date:string; code:string; name:string; returns:Record<Span, number | null>}[];
  stats: {
    span: Span;
    valid: number;
    missing: number;
    pending: number;
    min: number | null;
    p25: number | null;
    median: number | null;
    p75: number | null;
    max: number | null;
    positive: number;
    flat: number;
    negative: number;
  }[];
}

const spans: Span[] = [5, 10, 20];
type Bucket = {values:number[]; missing:number; pending:number};

function cutoffIndex({dates, calendarVerified, expectedDate}: MarketData, asOf: string) {
  if (!calendarVerified || !dates.length || expectedDate !== dates.at(-1) ||
      dates.some((day, i) => !validDate(day) || (i > 0 && day <= dates[i-1])))
    throw Error('日线与交易日历未对齐，保留上次 ETF 统计。');
  const cutoff = dates.findLastIndex(day => day <= asOf);
  if (!validDate(asOf) || cutoff < 0) throw Error('截止日期无效或早于日线窗口。');
  return cutoff;
}

function quantile(sorted: number[], p: number) {
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const a = sorted[lower], b = sorted[Math.ceil(position)];
  return a + (b - a) * (position - lower);
}

// Signals use adjacent, fully observed quadrants. Maturity never determines event membership.
export function rotationStudy(data: MarketData, pool: Record<string, string>, asOf: string): RotationStudy {
  const cutoff = cutoffIndex(data, asOf);
  const bench = data.prices[baseCode];
  const buckets: Record<Span, Bucket> = {
    5: {values:[], missing:0, pending:0},
    10: {values:[], missing:0, pending:0},
    20: {values:[], missing:0, pending:0}
  };
  const events: RotationStudy['events'] = [];
  let skipped = 0;
  for (const [code, name] of Object.entries(pool)) {
    const asset = data.prices[code];
    for (let t = 21; t <= cutoff; t++) {
      const before = asset && bench && point(asset, bench, t-1);
      const now = asset && bench && point(asset, bench, t);
      if (!before || !now) { skipped++; continue; }
      if (before.q !== 3 || now.q !== 0) continue;

      const returns: Record<Span, number | null> = {5:null, 10:null, 20:null};
      for (const span of spans) {
        const bucket = buckets[span];
        if (t + span > cutoff) { bucket.pending++; continue; }
        const diff = spread(data, code, baseCode, t + span, span);
        if (diff === null || !Number.isFinite(diff)) { bucket.missing++; continue; }
        returns[span] = diff;
        bucket.values.push(diff);
      }
      events.push({date:data.dates[t], code, name, returns});
    }
  }

  const stats = spans.map(span => {
    const {values, missing, pending} = buckets[span];
    values.sort((a,b) => a - b);
    const positive = values.filter(v => v > 0).length;
    const negative = values.filter(v => v < 0).length;
    return {
      span, valid:values.length, missing, pending,
      min:values[0] ?? null, p25:quantile(values, .25), median:quantile(values, .5),
      p75:quantile(values, .75), max:values.at(-1) ?? null,
      positive, flat:values.length-positive-negative, negative
    };
  });
  return {start:data.dates[0], end:data.dates[cutoff], skipped, events, stats};
}
