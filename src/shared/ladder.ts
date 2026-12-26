// Shared contract for the 30-trading-day consecutive limit-up ladder.
// Used by both the Node.js server and the browser component.
import {validDate} from './rotation.ts';

export interface LadderStock {
  /** Full upstream thscode, for example 603986.SH. */
  code: string;
  name: string;
  /** Actual consecutive limit-up board count (2, 3, ...). */
  level: number;
  /** Whether the stock sealed the limit-up again on the next trading day; null means unknown. */
  next: boolean | null;
}

export interface LadderDay {
  /** Standard Shanghai business day in YYYY-MM-DD format. */
  date: string;
  stocks: LadderStock[];
}

export interface LadderPayload {
  /** Ready time reported by the upstream endpoint (Unix ms). */
  timestamp: number;
  /** Business days in strictly descending order (newest first). */
  days: LadderDay[];
}

export const ladderTiers = [
  {key: 'two_board', label: '2板', min: 2, max: 2, promotion: '二进三'},
  {key: 'three_board', label: '3板', min: 3, max: 3, promotion: '三进四'},
  {key: 'four_board', label: '4板', min: 4, max: 4, promotion: '四进五'},
  {key: 'five_board', label: '5板', min: 5, max: 5, promotion: '五进六'},
  {key: 'six_board', label: '6板', min: 6, max: 6, promotion: '六进七'},
  {key: 'seven_over', label: '7板+', min: 7, max: null, promotion: '七板以上晋级'}
] as const;

export type LadderTierKey = (typeof ladderTiers)[number]['key'];
export type LadderTier = (typeof ladderTiers)[number];

const exactTiers: readonly LadderTierKey[] = [
  'two_board', 'three_board', 'four_board', 'five_board', 'six_board'
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The live feed uses YYYY-MM-DD, while the documented example uses YYYYMMDD. */
export function standardLadderDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const date = value.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  return validDate(date) ? date : null;
}

/** Map an actual board count to its display tier. Levels below 2 are not part of the ladder. */
export function ladderTierOf(level: number): LadderTierKey | null {
  if (!Number.isSafeInteger(level) || level < 2) return null;
  if (level >= 7) return 'seven_over';
  return exactTiers[level - 2] ?? null;
}

/**
 * Validate and clean a payload received from our own API.
 * Unknown fields are dropped and days are returned newest first. Invalid rows,
 * invalid/duplicate dates and duplicate stock codes on the same day return null.
 */
export function parseLadderPayload(value: unknown): LadderPayload | null {
  if (!isRecord(value)) return null;
  const {timestamp, days} = value;
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
  if (!Array.isArray(days)) return null;

  const seenDates = new Set<string>();
  const parsedDays: LadderDay[] = [];
  for (const rawDay of days) {
    if (!isRecord(rawDay)) return null;
    const {date, stocks} = rawDay;
    if (typeof date !== 'string' || !validDate(date) || seenDates.has(date)) return null;
    seenDates.add(date);
    if (!Array.isArray(stocks)) return null;

    const seenCodes = new Set<string>();
    const parsedStocks: LadderStock[] = [];
    for (const rawStock of stocks) {
      if (!isRecord(rawStock)) return null;
      const {code, name, level, next} = rawStock;
      if (typeof code !== 'string' || !code.trim() || seenCodes.has(code)) return null;
      if (typeof name !== 'string' || !name.trim()) return null;
      if (typeof level !== 'number' || !Number.isSafeInteger(level) || level < 2) return null;
      if (next !== true && next !== false && next !== null) return null;
      seenCodes.add(code);
      parsedStocks.push({code, name, level, next});
    }
    parsedDays.push({date, stocks: parsedStocks});
  }

  parsedDays.sort((a, b) => b.date.localeCompare(a.date));
  return {timestamp, days: parsedDays};
}

export function isLadderPayload(value: unknown): value is LadderPayload {
  return parseLadderPayload(value) !== null;
}

export function ladderTierStocks(stocks: readonly LadderStock[], tier: LadderTierKey): LadderStock[] {
  return stocks.filter(stock => ladderTierOf(stock.level) === tier);
}

export interface LadderPromotionStat {
  tier: LadderTierKey;
  label: string;
  /** Promotion path text such as 二进三. */
  promotion: string;
  promoted: number;
  broken: number;
  unknown: number;
  /** Effective sample: promoted + broken. Unknown values are excluded. */
  sample: number;
  /** promoted / sample, or null when there is no effective sample. */
  rate: number | null;
}

/** Aggregate next-day promotion rates by tier over the supplied days. */
export function ladderPromotions(days: readonly LadderDay[]): LadderPromotionStat[] {
  const totals = new Map<LadderTierKey, {promoted: number; broken: number; unknown: number}>();
  for (const tier of ladderTiers) totals.set(tier.key, {promoted: 0, broken: 0, unknown: 0});

  for (const day of days) {
    for (const stock of day.stocks) {
      const key = ladderTierOf(stock.level);
      if (!key) continue;
      const total = totals.get(key);
      if (!total) continue;
      if (stock.next === true) total.promoted++;
      else if (stock.next === false) total.broken++;
      else total.unknown++;
    }
  }

  return ladderTiers.map(tier => {
    const total = totals.get(tier.key) ?? {promoted: 0, broken: 0, unknown: 0};
    const sample = total.promoted + total.broken;
    return {
      tier: tier.key,
      label: tier.label,
      promotion: tier.promotion,
      promoted: total.promoted,
      broken: total.broken,
      unknown: total.unknown,
      sample,
      rate: sample ? total.promoted / sample : null
    };
  });
}

// Purely illustrative local sample names/codes. They are not real securities or quotes.
const demoPrefixes = ['示例', '演示', '沙盘', '样例', '虚拟', '模拟', '教学', '样本', '推演', '示意', '测试', '练习'];
const demoIndustries = ['科技', '医药', '能源', '电子', '材料', '汽车', '软件', '电力', '通信', '化工', '机械', '消费'];
const demoPool = Array.from({length: 48}, (_, i) => ({
  code: i % 2 === 0
    ? String(600100 + i * 37).padStart(6, '0') + '.SH'
    : String(1000 + i * 41).padStart(6, '0') + '.SZ',
  name: demoPrefixes[i % demoPrefixes.length] + demoIndustries[Math.floor(i / demoPrefixes.length) % demoIndustries.length]
}));

/**
 * Deterministic local demo payload covering 30 weekdays ending 2026-12-08.
 * The latest day keeps every next value unknown, like an unfinished next session.
 */
export function demoLadder(): LadderPayload {
  const dates: string[] = [];
  const cursor = new Date(Date.UTC(2026, 11, 8));
  while (dates.length < 30) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  const days: LadderDay[] = dates.map((date, dayIndex) => {
    const topLevel = 7 + ((dayIndex + 2) % 3);
    const levels: Array<{level: number; count: number}> = [
      {level: 2, count: 6 + dayIndex % 3},
      {level: 3, count: 3 + (dayIndex + 1) % 3},
      {level: 4, count: 2 + dayIndex % 2},
      {level: 5, count: 1 + (dayIndex + 2) % 2},
      {level: 6, count: dayIndex % 3 === 0 ? 1 : 0},
      {level: topLevel, count: 1}
    ];
    const stocks: LadderStock[] = [];
    let slot = (dayIndex * 5) % demoPool.length;
    let row = 0;
    for (const {level, count} of levels) {
      for (let i = 0; i < count; i++, row++, slot = (slot + 1) % demoPool.length) {
        const base = demoPool[slot];
        let next: boolean | null;
        if (dayIndex === 0) next = null;
        else if ((dayIndex + row) % 13 === 0) next = null;
        else next = ((dayIndex * 7 + row * 3 + level * 2) % 10) < 4 + Math.floor(Math.min(level, 9) / 2);
        stocks.push({code: base.code, name: base.name, level, next});
      }
    }
    return {date, stocks};
  });

  return {timestamp: Date.parse('2026-12-08T15:00:00+08:00'), days};
}
