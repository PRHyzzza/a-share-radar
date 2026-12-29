import {shDate} from './providers.ts';

export type EventKind = 'dragon' | 'monitor' | 'anomaly' | 'notice' | 'news';

export interface EventRow {
  kind: EventKind;
  title: string;
  source: string;
  published: number | null;
  latest?: number;
  url: string | null;
  detail: string;
  hypothesis: boolean;
}

type UnknownRecord = Record<string, unknown>;

const MALFORMED_MESSAGE = '响应数据结构异常';
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g;
const URL_DANGEROUS_CHARS = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/;
const MAX_TITLE = 140;
const MAX_SOURCE = 48;
const MAX_DETAIL = 220;

const DEFAULT_SOURCE: Record<EventKind, string> = {
  dragon: '同花顺扶摇龙虎榜',
  monitor: '同花顺扶摇监控',
  anomaly: '同花顺扶摇异动',
  notice: '同花顺扶摇公告',
  news: '同花顺扶摇新闻',
};

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): UnknownRecord {
  if (!isRecord(value)) throw new Error(MALFORMED_MESSAGE);
  return value;
}

function asList(data: UnknownRecord, key: string): unknown[] {
  const value = data[key];
  if (!Array.isArray(value)) throw new Error(MALFORMED_MESSAGE);
  return value;
}

function isValidEpochMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < 8640000000000000 - 28800000;
}

function isPublishedOnDay(value: unknown, date: string, cutoff: number, observed: number): value is number {
  return isValidEpochMs(value) && shDate(value) === date && value <= Math.min(cutoff, observed);
}

function missingTimeAllowed(observed: number, cutoff: number, date: string): boolean {
  return shDate(observed) === date && observed <= cutoff;
}

function cleanText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  const compact = value.replace(CONTROL_CHARS, ' ').replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ').trim();
  return compact.length <= maxLength ? compact : [...compact].slice(0, maxLength - 1).join('').trimEnd() + '…';
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || URL_DANGEROUS_CHARS.test(value)) return null;
  const raw = value.trim();
  if (/[\s\\]/.test(raw) || !/^https?:\/\/[^/?#\\]/i.test(raw)) return null;
  const parsed = URL.parse(raw);
  return parsed && !parsed.username && !parsed.password ? parsed.href : null;
}

function wanText(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  if (value !== 0 && Math.abs(value) < 100) return value + ' 元';
  return Number((value / 10000).toFixed(2)) + ' 万元';
}

function buildDragon(data: unknown, code: string, date: string, cutoff: number, observed: number): EventRow[] {
  const root = asRecord(data);
  if (root.trade_date !== date || root.board_type !== 'all') {
    throw new Error(MALFORMED_MESSAGE);
  }
  const list = asList(root, 'stock_items');
  if (!missingTimeAllowed(observed, cutoff, date)) return [];

  const rows: EventRow[] = [];
  for (const item of list) {
    if (!isRecord(item) || item.thscode !== code) continue;

    const rangeDays = item.range_days;
    if (rangeDays !== 1 && rangeDays !== 3) continue;

    const title = rangeDays === 1 ? '单日榜' : '3 日榜';
    const detail = '净买入 ' + wanText(item.net_value) + ' · 机构净买入 ' + wanText(item.org_net_value);

    rows.push({kind:'dragon', title, source:DEFAULT_SOURCE.dragon, published:null,
      url:null, detail, hypothesis:false});
  }
  return rows;
}

function buildMonitor(data: unknown, code: string, date: string, cutoff: number, observed: number): EventRow[] {
  const root = asRecord(data);
  const list = asList(root, 'item');
  if (!missingTimeAllowed(observed, cutoff, date)) return [];

  const rows: EventRow[] = [];
  for (const item of list) {
    if (!isRecord(item) || item.thscode !== code) continue;

    const monitorType = item.monitor_type;
    if (typeof monitorType !== 'number' || !Number.isInteger(monitorType)) continue;

    const startValue = item.start_date_ms;
    if (!isValidEpochMs(startValue)) continue;
    const startDate = shDate(startValue);
    if (startDate > date) continue;

    const rawEnd = item.end_date_ms;
    let hasEnd = false;
    if (rawEnd !== null && rawEnd !== undefined) {
      if (!isValidEpochMs(rawEnd)) continue;
      const endDate = shDate(rawEnd);
      if (endDate < date) continue;
      if (rawEnd < startValue) continue;
      hasEnd = endDate === date;
    }

    const title = monitorType === 1 || monitorType === 2 ? '严重异动' : '重点监控';
    const rangeText = hasEnd ? `${startDate} 至 ${date}` : `${startDate} 起`;
    const detail = cleanText(`监控区间 ${rangeText}`, MAX_DETAIL);

    rows.push({kind:'monitor', title, source:DEFAULT_SOURCE.monitor, published:null,
      url:null, detail, hypothesis:false});
  }
  return rows;
}

function buildNotice(data: unknown, code: string, date: string, cutoff: number, observed: number): EventRow[] {
  const root = asRecord(data);
  const list = asList(root, 'items');
  if (!missingTimeAllowed(observed, cutoff, date)) return [];

  const rows: EventRow[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;
    if (item.date !== date || (item.thscode != null && item.thscode !== code)) continue;

    const title = cleanText(item.title, MAX_TITLE);
    if (title === '') continue;

    rows.push({kind:'notice', title, source:DEFAULT_SOURCE.notice, published:null,
      url:safeUrl(item.pc_url), detail:'', hypothesis:false});
  }
  return rows;
}

function buildAnomaly(data: unknown, code: string, date: string, cutoff: number, observed: number): EventRow[] {
  const root = asRecord(data);
  const list = asList(root, 'items');

  const rows: EventRow[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;

    if (item.thscode != null && item.thscode !== code) continue;
    const published = item.first_publish_time;
    if (!isPublishedOnDay(published, date, cutoff, observed)) continue;

    const times = [item.create_time, item.last_anomaly_time, item.tag_code_update_time].filter(t => t != null);
    if (!times.every(isValidEpochMs)) continue;
    const latest = Math.max(published, ...times);
    if (latest > Math.min(cutoff, observed)) continue;
    // First publication dates the event, not later edits to the prose.
    const historical = observed > cutoff;
    const title = historical && item.tag_code_update_time == null ? '异动解读' :
      cleanText(item.tag_name, MAX_TITLE) || '异动解读';
    const detail = historical ? '跨日补查，无法核实当时的解读正文。' : cleanText(item.analysis_content, MAX_DETAIL);

    rows.push({kind:'anomaly', title, source:DEFAULT_SOURCE.anomaly, published, latest,
      url:safeUrl(item.link_url), detail, hypothesis:true});
  }
  return rows;
}

function buildNews(data: unknown, code: string, date: string, cutoff: number, observed: number): EventRow[] {
  const root = asRecord(data);
  const list = asList(root, 'items');

  const rows: EventRow[] = [];
  for (const item of list) {
    if (!isRecord(item)) continue;

    if (item.thscode != null && item.thscode !== code) continue;
    const published = item.publish_time_ms;
    if (!isPublishedOnDay(published, date, cutoff, observed)) continue;

    const title = cleanText(item.title, MAX_TITLE);
    if (title === '') continue;

    const source = cleanText(item.source, MAX_SOURCE) || DEFAULT_SOURCE.news;

    rows.push({kind:'news', title, source, published,
      url:safeUrl(item.jump_url), detail:'', hypothesis:false});
  }
  return rows;
}

function finalize(rows: EventRow[]): EventRow[] {
  const unique = new Map(rows.map(row => [JSON.stringify(row), row]));
  return [...unique.values()].sort((a, b) => (b.published ?? -1) - (a.published ?? -1));
}

export function eventRows(kind: EventKind, data: unknown, code: string, date: string, cutoff: number, observed: number): EventRow[] {
  switch (kind) {
    case 'dragon':
      return finalize(buildDragon(data, code, date, cutoff, observed));
    case 'monitor':
      return finalize(buildMonitor(data, code, date, cutoff, observed));
    case 'anomaly':
      return finalize(buildAnomaly(data, code, date, cutoff, observed));
    case 'notice':
      return finalize(buildNotice(data, code, date, cutoff, observed));
    case 'news':
      return finalize(buildNews(data, code, date, cutoff, observed));
    default:
      throw new Error(MALFORMED_MESSAGE);
  }
}
