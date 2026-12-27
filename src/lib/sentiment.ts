import {temperatureReason, temperatureScore} from '../shared/sentiment-stats.ts';
import type {BoardLevel, BoardStats, MarketSnapshot, SentimentPayload} from '../shared/types.ts';

export type TrendDay = Pick<BoardStats, 'date' | 'sealed' | 'opened' | 'sealRate'> & {
  highest?: number | null;
  levels?: BoardLevel[];
};
export const promotionModes = [
  {mode: 'two', label: '二板档', tier: 1},
  {mode: 'three', label: '三板档', tier: 2},
  {mode: 'four', label: '四板档', tier: 3},
  {mode: 'five-plus', label: '五板以上', tier: 4}
] as const;
export type PromotionMode = (typeof promotionModes)[number]['mode'];
export type TrendMode = 'count' | 'rate' | 'highest' | PromotionMode | 'temperature';
export const trendModes: readonly {mode: TrendMode; label: string}[] = [
  {mode: 'highest', label: '最高板'},
  ...promotionModes,
  {mode: 'temperature', label: '历史温度'}
];

export const levels = ['首板', '二板', '三板', '四板', '五板以上'];
export const palette = ['#16a578', '#68c3a9', '#a6b5ce', '#f0a266', '#e55950'];
export const labels = ['冰点', '偏冷', '分化', '偏热', '过热'];
export const bins = ['≤-7', '-7~-5', '-5~-3', '-3~0', '平盘', '0~3', '3~5', '5~7', '≥7'];

export const fmt = (n: number | null | undefined) => n == null ? '—' : n.toLocaleString('zh-CN');
export const pct = (v: number | null | undefined) => v == null ? '—' : (v * 100).toFixed(1) + '%';
export const sign = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
export const day = (t: number) => new Date(t + 28800000).toISOString().slice(0, 10);
export const time = (t: number) => new Date(t + 28800000).toISOString().slice(11, 16);
export const minuteTime = (t: number) => day(t) + ' ' + time(t);
export const fullTime = (t: number) => {
  const iso = new Date(t + 28800000).toISOString();
  return iso.slice(0, 10) + ' ' + iso.slice(11, 19);
};

/** Ready-time text for the full-market snapshot, including the pagination range when it differs. */
export function snapshotReady(market: MarketSnapshot): string {
  const earliest = market.earliestTimestamp ?? market.timestamp;
  const latest = market.latestTimestamp ?? market.timestamp;
  const first = minuteTime(earliest), last = minuteTime(latest);
  return first === last ? first : first + ' 至 ' + last;
}

export function example(): SentimentPayload {
  const date = '2026-12-08', timestamp = Date.parse(date + 'T15:00:00+08:00');
  return {
    board: {
      date, timestamp, sealed: 68, opened: 23, touched: 91, sealRate: 68 / 91, highest: 8,
      levels: [48, 12, 5, 1, 2].map((count, i) => ({level: i + 1, count, rate: [null, .255, .333, .2, .4][i]}))
    },
    market: {
      date, timestamp, up: 3459, down: 1726, flat: 102, total: 5287, universe: 5356,
      median: .71, turnover: 1856732000000, bins: [46, 137, 314, 1229, 102, 2431, 637, 225, 166],
      turnoverCoverage: {valid: 5287, total: 5287}
    },
    warnings: []
  };
}

export function sampleHistory(): TrendDay[] {
  const dates = ['11-25', '11-26', '11-27', '11-30', '12-01', '12-02', '12-03', '12-04', '12-07', '12-08'];
  const highest = [5, 6, 4, 7, 8, 5, 4, 4, 6, 8];
  const rates = [
    [.30, .35, .28, .40, .45, .33, .25, .29, .38, .42],
    [.25, .30, .20, .35, .40, .25, .18, .22, .33, .36],
    [.20, .25, .17, .30, .33, .20, .15, .18, .28, .30],
    [.40, .45, .33, .50, .55, .40, .30, .35, .45, .50]
  ];
  return dates.map((day, i) => {
    const sealed = [39, 52, 44, 61, 76, 51, 37, 43, 57, 68][i];
    const opened = [28, 22, 24, 18, 26, 31, 34, 26, 21, 23][i];
    const counts = [Math.round(sealed * .65), Math.round(sealed * .18), Math.round(sealed * .08),
      Math.round(sealed * .04), Math.max(1, Math.round(sealed * .05))];
    return {
      date: '2026-' + day, sealed, opened, sealRate: sealed / (sealed + opened), highest: highest[i],
      levels: levels.map((_, j) => ({level: j + 1, count: counts[j], rate: j ? rates[j - 1][i] : null}))
    };
  });
}

export function sampleTemperatures(): Record<string, number> {
  const values = [42, 50, 47, 58, 66, 52, 40, 46, 57, 69];
  const map: Record<string, number> = {};
  sampleHistory().forEach((day, i) => { map[day.date] = values[i]; });
  return map;
}

/** Weighted score contributions when the composite temperature is available. */
export function scoreParts(data: Pick<SentimentPayload, 'market' | 'board'> | null | undefined): {up: number; seal: number} | null {
  if (scoreOf(data) == null) return null;
  const m = data!.market!, b = data!.board!;
  return {up: 60 * m.up / m.total, seal: 40 * b.sealRate!};
}

export const fmtPoints = (v: number | null | undefined) => v == null ? '—' : String(Number(v.toFixed(1)));

/** Value plotted for a trend mode; null marks an unknown point that breaks the line. */
export function trendValue(day: TrendDay | undefined, mode: TrendMode,
  temperatures: Record<string, number> = {}): number | null {
  if (!day) return null;
  if (mode === 'rate') return validRate(day.sealRate);
  if (mode === 'highest') {
    return typeof day.highest === 'number' && Number.isFinite(day.highest) && day.highest >= 0 ? day.highest : null;
  }
  if (mode === 'temperature') {
    const v = temperatures[day.date];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100 ? v : null;
  }
  const tier = promotionModes.find(row => row.mode === mode);
  return tier ? validRate(day.levels?.find(row => row.level === tier.tier + 1)?.rate) : null;
}

function validRate(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1 ? v : null;
}

export function scoreOf(data: Pick<SentimentPayload, 'market' | 'board'> | null | undefined): number | null {
  return temperatureScore(data?.board, data?.market);
}

/** Explanation shown when the composite temperature is not scored. */
export function scoreNote(data: Pick<SentimentPayload, 'market' | 'board'> | null | undefined): string | null {
  return temperatureReason(data?.board, data?.market);
}

export function bandOf(score: number | null): number | null {
  return score == null ? null : Math.min(Math.floor(score / 20), 4);
}

function readyAt(t: number | null | undefined): string | null {
  return t == null ? null : fullTime(t);
}

export function exportRows(state: SentimentPayload, demo: boolean, days: TrendDay[], missing: string[] = []): (string | number | null)[][] {
  const {board: b, market: m} = state;
  const score = scoreOf(state), note = scoreNote(state);
  const rows: (string | number | null)[][] = [
    ['来源', '快照日期', '快照最早就绪时间', '快照最晚就绪时间', '快照日期核实',
      '涨停统计日期', '涨停统计就绪时间', '情绪温度', '评分说明',
      '上涨', '平盘', '下跌', '有效家数', '涨跌幅中位数(%)', '成交额(元)',
      '触板', '涨停', '炸板', '封板率', '最高连板', ...levels, ...levels.slice(1).map(l => l + '晋级率')],
    [demo ? '模拟示例' : '同花顺',
      m?.date ?? null, readyAt(m ? (m.earliestTimestamp ?? m.timestamp) : null),
      readyAt(m ? (m.latestTimestamp ?? m.timestamp) : null),
      m ? (m.calendarVerified === false ? '否' : '是') : null,
      b?.date ?? null, readyAt(b?.timestamp), score, score == null ? note : null,
      m?.up ?? null, m?.flat ?? null, m?.down ?? null, m?.total ?? null, m?.median ?? null, m?.turnover ?? null,
      b?.touched ?? null, b?.sealed ?? null, b?.opened ?? null, b?.sealRate ?? null, b?.highest ?? null,
      ...levels.map((_, i) => b?.levels[i]?.count ?? null),
      ...levels.slice(1).map((_, i) => b?.levels[i + 1]?.rate ?? null)]
  ];
  if (days.length || missing.length) {
    const byDate = new Map(days.map(d => [d.date, d]));
    const dates = [...new Set([...days.map(d => d.date), ...missing])].sort();
    rows.push([], ['交易日', '涨停', '炸板', '封板率'],
      ...dates.map(date => {
        const d = byDate.get(date);
        return [date, d?.sealed ?? null, d?.opened ?? null, d?.sealRate ?? null];
      }));
  }
  return rows;
}
