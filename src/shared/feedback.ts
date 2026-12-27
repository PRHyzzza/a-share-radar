import {validDate} from './rotation.ts';
// Shared contract for "昨日涨停今日反馈" (yesterday limit-up feedback today).
// Used by both the Node.js server and the browser component.

/** One stock in a feedback group. All prices are percentage values, never fractions. */
export interface FeedbackStock {
  /** Full THS code, e.g. 600001.SH. */
  code: string;
  name: string;
  /** Today's price change (%). */
  change: number | null;
  /** Today's call-auction change (%). */
  auction: number | null;
  /** Whether the stock hit limit-down today. */
  down: boolean | null;
  /** Yesterday's consecutive limit-up count. */
  streak: number | null;
}

/**
 * sealed: yesterday's sealed limit-ups; broken: yesterday's broken boards;
 * failed: stocks that were on a consecutive limit-up streak the day before yesterday
 * but did not seal yesterday. null means the whole group is unavailable; [] means no samples.
 */
export interface FeedbackPayload {
  date: string;
  previous: string;
  timestamp: number;
  sealed: FeedbackStock[] | null;
  broken: FeedbackStock[] | null;
  failed: FeedbackStock[] | null;
  warnings: string[];
}

export type FeedbackGroup = 'sealed' | 'broken' | 'failed';

export const feedbackGroups: readonly FeedbackGroup[] = ['sealed', 'broken', 'failed'];

export const feedbackLabels: Record<FeedbackGroup, string> = {
  sealed: '昨涨停',
  broken: '昨炸板',
  failed: '昨日断板'
};

export interface FeedbackMetric {
  /** null when the group is unavailable or there is no valid sample. Zero is preserved. */
  value: number | null;
  /** Rows with a usable value for this metric. */
  valid: number;
  /** Rows in the source group (or the streak >= 2 pool for the continuation ratio). */
  total: number;
  /** false when the whole source group is null. */
  available: boolean;
}

export interface FeedbackStats {
  /** 昨涨停股今日平均涨幅 (%) */
  sealedAvg: FeedbackMetric;
  /** 昨涨停股今日竞价均值 (%) */
  sealedAuction: FeedbackMetric;
  /** 昨炸板股今日平均涨幅 (%) */
  brokenAvg: FeedbackMetric;
  /** 昨日连板股（昨涨停且 streak >= 2）今日上涨比例 (0-1) */
  continuationUp: FeedbackMetric;
  /** 昨断板股今日平均涨幅 (%) */
  failedAvg: FeedbackMetric;
  /** 昨涨停今日跌停数 (count) */
  sealedDown: FeedbackMetric;
}

function finite(value: number | null): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function mean(
  rows: FeedbackStock[] | null,
  pick: (row: FeedbackStock) => number | null
): FeedbackMetric {
  if (!rows) return {value: null, valid: 0, total: 0, available: false};
  let sum = 0, valid = 0;
  for (const row of rows) {
    const value = pick(row);
    if (!finite(value)) continue;
    sum += value;
    valid++;
  }
  return {value: valid ? sum / valid : null, valid, total: rows.length, available: true};
}

function continuation(rows: FeedbackStock[] | null): FeedbackMetric {
  if (!rows) return {value: null, valid: 0, total: 0, available: false};
  let pool = 0, valid = 0, up = 0;
  for (const row of rows) {
    const streak = row.streak;
    if (!finite(streak) || streak < 2) continue;
    pool++;
    const change = row.change;
    if (!finite(change)) continue;
    valid++;
    if (change > 0) up++;
  }
  return {value: valid ? up / valid : null, valid, total: pool, available: true};
}

function downCount(rows: FeedbackStock[] | null): FeedbackMetric {
  if (!rows) return {value: null, valid: 0, total: 0, available: false};
  let known = 0, down = 0;
  for (const row of rows) {
    if (typeof row.down !== 'boolean') continue;
    known++;
    if (row.down) down++;
  }
  // An empty available group genuinely has zero limit-down stocks; an all-unknown group does not.
  const value = known || !rows.length ? down : null;
  return {value, valid: known, total: rows.length, available: true};
}

export function aggregateFeedback(
  payload: Pick<FeedbackPayload, 'sealed' | 'broken' | 'failed'>
): FeedbackStats {
  const {sealed, broken, failed} = payload;
  return {
    sealedAvg: mean(sealed, row => row.change),
    sealedAuction: mean(sealed, row => row.auction),
    brokenAvg: mean(broken, row => row.change),
    continuationUp: continuation(sealed),
    failedAvg: mean(failed, row => row.change),
    sealedDown: downCount(sealed)
  };
}

function nullableFinite(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isFinite(value));
}

function readStock(raw: unknown): FeedbackStock | null {
  if (!raw || typeof raw !== 'object') return null;
  const {code, name, change, auction, down, streak} = raw as Record<string, unknown>;
  if (typeof code !== 'string' || !code.trim()) return null;
  if (typeof name !== 'string' || !name.trim()) return null;
  if (!nullableFinite(change) || !nullableFinite(auction)) return null;
  if (down !== null && typeof down !== 'boolean') return null;
  if (streak !== null && (typeof streak !== 'number' || !Number.isSafeInteger(streak) || streak < 0)) return null;
  return {code, name, change, auction, down, streak};
}

function readGroup(raw: unknown): FeedbackStock[] | null | undefined {
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const rows: FeedbackStock[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const row = readStock(item);
    if (!row || seen.has(row.code)) return undefined;
    seen.add(row.code);
    rows.push(row);
  }
  return rows;
}

/** Validate an API payload, enforce the requested date and strip unknown fields. */
export function readFeedback(body: unknown, date: string): FeedbackPayload | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  const {previous, timestamp, warnings: rawWarnings} = raw;
  if (raw.date !== date || !validDate(date) || typeof previous !== 'string' ||
      !validDate(previous) || previous >= date) return null;
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp <= 0) return null;
  if (!Array.isArray(rawWarnings)) return null;
  const warnings: string[] = [];
  for (const warning of rawWarnings) {
    if (typeof warning !== 'string') return null;
    warnings.push(warning);
  }
  const sealed = readGroup(raw.sealed);
  const broken = readGroup(raw.broken);
  const failed = readGroup(raw.failed);
  if (sealed === undefined || broken === undefined || failed === undefined) return null;
  return {date, previous, timestamp, sealed, broken, failed, warnings};
}

function previousWeekday(date: string): string {
  const parsed = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(parsed)) return '';
  const cursor = new Date(parsed);
  do {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  } while (cursor.getUTCDay() === 0 || cursor.getUTCDay() === 6);
  return cursor.toISOString().slice(0, 10);
}

// Purely illustrative sample rows. They are not real quotes or recommendations.
const sampleSealed: FeedbackStock[] = [
  {code: '600101.SH', name: '示例科技', change: 10.02, auction: 3.5, down: false, streak: 1},
  {code: '000102.SZ', name: '演示医药', change: 5.2, auction: 1.2, down: false, streak: 2},
  {code: '300103.SZ', name: '样张能源', change: 0, auction: 0, down: false, streak: 2},
  {code: '600104.SH', name: '模拟电子', change: -4.5, auction: -1.8, down: false, streak: 3},
  {code: '688105.SH', name: '样例材料', change: 12, auction: null, down: false, streak: 1},
  {code: '002106.SZ', name: '沙盘汽车', change: null, auction: null, down: null, streak: null},
  {code: '600107.SH', name: '虚拟电力', change: -10, auction: -5, down: true, streak: 4}
];

const sampleBroken: FeedbackStock[] = [
  {code: '600201.SH', name: '示例软件', change: 6.12, auction: 2, down: false, streak: 1},
  {code: '300202.SZ', name: '演示化工', change: -2.3, auction: -0.5, down: false, streak: 1},
  {code: '002203.SZ', name: '样张通信', change: 0, auction: 0, down: false, streak: 1},
  {code: '600204.SH', name: '模拟地产', change: null, auction: null, down: false, streak: null}
];

const sampleFailed: FeedbackStock[] = [
  {code: '600301.SH', name: '样例商贸', change: -6.8, auction: -3.2, down: false, streak: 0},
  {code: '000302.SZ', name: '沙盘钢铁', change: 2.4, auction: 1.1, down: false, streak: 0},
  {code: '300303.SZ', name: '虚拟传媒', change: -10.01, auction: -4.5, down: true, streak: 0}
];

/** Local demo payload. Never fetched from the network. */
export function demoFeedback(date: string): FeedbackPayload {
  const parsed = Date.parse(date + 'T15:00:00+08:00');
  return {
    date,
    previous: previousWeekday(date),
    timestamp: Number.isFinite(parsed) ? parsed : 0,
    sealed: sampleSealed.map(row => ({...row})),
    broken: sampleBroken.map(row => ({...row, auction: null, streak: null})),
    failed: sampleFailed.map(row => ({...row, auction: null, streak: null})),
    warnings: []
  };
}
