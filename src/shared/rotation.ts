// The calculation layer has no DOM or network dependencies.
// It is shared by the browser app and the local Node.js server.
import {cleanTurnover, volumeStats} from './volume.ts';
import type {
  IndexStats, MarketData, MissingSymbol, Point, RawSeries, RawTurnovers, RotationRow, Snapshot, TrailPoint, Trajectory
} from './types.ts';

export const sectors: Record<string, string> = {
  sh512690: '白酒', sh515170: '食品饮料', sz159766: '旅游', sh512480: '半导体',
  sh512010: '医药', sz159996: '家电', sz159825: '农业', sz159865: '养殖',
  sz159611: '电力', sh512800: '银行', sz159755: '电池', sh515030: '新能源汽车',
  sh512880: '券商', sh512200: '地产', sh512660: '军工', sh512980: '传媒',
  sh515790: '光伏', sh515220: '煤炭', sh515880: '通信', sh512400: '有色金属',
  sh515070: '人工智能'
};
export const indices: Record<string, string> = {
  sh000300: '沪深300', sh000001: '上证指数', sz399001: '深证成指',
  sz399006: '创业板指', sh000688: '科创50'
};
export const names: Record<string, string> = {...indices, ...sectors};
export const indexCodes = Object.keys(indices).slice(1);
export const groups = ['领先', '转弱', '落后', '改善'];
export const baseCode = 'sh000300';
export const symbols = Object.keys(names);
export const periods: Record<number, string> = {5: '近一周', 10: '近两周', 20: '近一月'};
export const historySize = 40;

export function quadrant(x: number, y: number): number {
  return x >= 0 ? (y >= 0 ? 0 : 1) : (y >= 0 ? 3 : 2);
}

export function validDate(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day;
}

const validPrice = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;

// Indices keep their built-in order; sector codes come from the dynamic pool
// when one is provided, otherwise from the built-in `sectors` table.
function recognizedCodes(sectorNames?: Record<string, string>): string[] {
  const pool = sectorNames ?? sectors;
  return [...new Set([...Object.keys(indices), ...Object.keys(pool)])];
}

function labelFor(code: string, pool: Record<string, string>): string {
  return pool[code] ?? names[code] ?? code;
}

export function symbolFor(raw: string, sectorNames?: Record<string, string>): string | undefined {
  const key = raw.toLowerCase();
  return recognizedCodes(sectorNames).find(code => {
    const lower = code.toLowerCase();
    return lower === key || lower.slice(2) === key ||
      lower.slice(2) + '.' + lower.slice(0, 2) === key;
  });
}

// The benchmark (CSI 300) defines the trading-day axis. A calendar, when
// supplied, extends/replaces that axis inside the benchmark's own first/last
// day; prices missing on any axis day become null instead of shortening the
// axis for every other symbol. Only leading benchmark days before every
// loaded industry has started are trimmed.
export function align(series: RawSeries, calendar?: string[], sectorNames?: Record<string, string>,
  rawTurnovers?: RawTurnovers): MarketData {
  if (!series[baseCode]) throw Error('缺少基准沪深300（000300）的日线。');
  const pool = sectorNames ?? sectors;
  const codes = recognizedCodes(sectorNames).filter(code => Object.hasOwn(series, code));
  const industryCodes = codes.filter(code => Object.hasOwn(pool, code));
  if (!industryCodes.length) throw Error('需要至少一只行业 ETF 的日线。');

  const rawBase = series[baseCode];
  const baseDays = Object.keys(rawBase);
  if (baseDays.some(day => !validDate(day))) throw Error('日期无效，请使用 YYYY-MM-DD。');
  baseDays.sort();
  let axis: string[];
  if (!baseDays.length) {
    axis = [];
  } else if (calendar) {
    if (!Array.isArray(calendar)) throw Error('日期无效，请使用 YYYY-MM-DD。');
    const first = baseDays[0], last = baseDays[baseDays.length - 1];
    axis = [...new Set(calendar.filter(day => typeof day === 'string' && day >= first && day <= last))];
    if (axis.some(day => !validDate(day))) throw Error('日期无效，请使用 YYYY-MM-DD。');
    axis.sort();
  } else {
    axis = baseDays;
  }

  let start: string | undefined;
  for (const code of industryCodes) {
    const firstDay = Object.keys(series[code]).filter(validDate).sort()[0];
    if (firstDay && (start === undefined || firstDay < start)) start = firstDay;
  }
  const dates = (start === undefined ? [] : axis.filter(day => day >= start)).slice(-500);
  if (dates.length <= historySize)
    throw Error('基准沪深300需要至少 41 个交易日，当前仅有 ' + dates.length + ' 个。');

  const prices: Record<string, (number | null)[]> = {};
  for (const c of codes) {
    const raw = series[c], label = labelFor(c, pool);
    prices[c] = dates.map(day => {
      const value: number | null | undefined = (raw as Record<string, number | null | undefined>)[day];
      if (value == null) return null;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
        throw Error(label + ' 有无效收盘价。');
      return value;
    });
  }
  // Optional turnover is aligned by date exactly like prices. Invalid values
  // (missing, NaN, negative, non-number) stay null; zero is kept. When no
  // aligned value is available at all, the property is omitted so legacy or
  // non-turnover sources never carry fabricated data.
  let turnovers: Record<string, (number | null)[]> | undefined;
  if (rawTurnovers) {
    const aligned: Record<string, (number | null)[]> = {};
    let hasAny = false;
    for (const c of codes) {
      const raw = rawTurnovers[c];
      aligned[c] = dates.map(day => cleanTurnover(raw?.[day]));
      if (aligned[c].some(value => value !== null)) hasAny = true;
    }
    if (hasAny) turnovers = aligned;
  }
  const data: MarketData = sectorNames ? {dates, prices, sectorNames} : {dates, prices};
  if (turnovers) data.turnovers = turnovers;
  return data;
}

export function fromCSV(text: string, calendar?: string[], sectorNames?: Record<string, string>): MarketData {
  const split = (s: string) => s.split(',').map(v => v.trim().replace(/^"(.*)"$/, '$1').trim());
  const lines = text.trim().split(/\r?\n/);
  const headers = split(lines[0]).map(s => s.toLowerCase());
  const cols = [['date', '日期', '交易日期'], ['code', '代码', '证券代码'], ['close', '收盘价', '收盘']]
    .map(aliases => headers.findIndex(h => aliases.includes(h)));
  if (cols.includes(-1)) throw Error('表头需要 date,code,close 三列（日期、代码、收盘价）。');
  const series: RawSeries = {};
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const fields = split(lines[i]);
    const [day, raw, value] = cols.map(col => fields[col] || '');
    const code = symbolFor(raw, sectorNames);
    const line = '第 ' + (i + 1) + ' 行';
    if (!code) throw Error(line + '的代码不在观察池中，请查看指标说明。');
    if (!validDate(day)) throw Error(line + '日期无效，应为 YYYY-MM-DD。');
    const price = Number(value);
    if (!(Number.isFinite(price) && price > 0)) throw Error(line + '的收盘价必须为正数。');
    series[code] ??= {};
    if (Object.hasOwn(series[code], day)) throw Error(line + '有重复的日期和代码。');
    series[code][day] = price;
  }
  return align(series, calendar, sectorNames);
}

const clean = (v: number) => Math.abs(v) < 1e-9 ? 0 : v;

export function point(asset: readonly number[], bench: readonly number[], t: number): Point;
export function point(asset: readonly (number | null)[], bench: readonly (number | null)[], t: number): Point | null;
export function point(asset: readonly (number | null)[], bench: readonly (number | null)[], t: number): Point | null {
  const a20 = asset[t - 20], a5 = asset[t - 5], a0 = asset[t];
  const b20 = bench[t - 20], b5 = bench[t - 5], b0 = bench[t];
  if (!validPrice(a20) || !validPrice(a5) || !validPrice(a0) ||
      !validPrice(b20) || !validPrice(b5) || !validPrice(b0)) return null;
  const x = clean(100 * (a0 / a20 / (b0 / b20) - 1));
  const y = clean(100 * (a0 / a5 - b0 / b5));
  return {x, y, q: quadrant(x, y)};
}

/** Build the daily trail up to and including `t`; never looks past `t`. */
function buildTrail(asset: readonly (number | null)[] | undefined,
  bench: readonly (number | null)[] | undefined, dates: string[], t: number): (TrailPoint | null)[] {
  const points: (TrailPoint | null)[] = [];
  const end = Math.min(t, dates.length - 1);
  for (let i = 0; i <= end; i++) {
    const p = asset && bench ? point(asset, bench, i) : null;
    points.push(p ? {...p, date: dates[i]} : null);
  }
  return points;
}

function trailSummary(points: (TrailPoint | null)[], t: number): {entered: string | null; streak: number} {
  const last = points[t] ?? null;
  if (!last) return {entered: null, streak: 0};
  let streak = 0, entered: string | null = null;
  for (let i = t; i >= 0; i--) {
    const p = points[i] ?? null;
    if (!p || p.q !== last.q) break;
    streak++;
    entered = p.date;
  }
  return {entered, streak};
}

// A round trip is a completed return to the quadrant held on the comparison
// day. A missing day is an unknown state: it breaks the excursion instead of
// bridging across the gap.
function intervalStats(points: (TrailPoint | null)[], from: number, to: number):
  {roundTrips: number; switches: number} {
  let switches = 0, roundTrips = 0, prevQ: number | null = null, away = false;
  const first = points[from] ?? null, q0 = first ? first.q : null;
  for (let i = from; i <= to; i++) {
    const p = points[i] ?? null;
    if (!p) { prevQ = null; away = false; continue; }
    if (prevQ !== null && p.q !== prevQ) switches++;
    if (q0 !== null && i > from) {
      if (p.q !== q0) away = true;
      else if (away) { roundTrips++; away = false; }
    }
    prevQ = p.q;
  }
  return {roundTrips, switches};
}

/** Daily quadrant trajectory for one industry up to `t` (no future prices). */
export function trajectory(data: MarketData, base: string, code: string, t: number): Trajectory {
  if (!indices[base] || !data.prices[base] || !data.dates[t] || !Number.isInteger(t) || t < 0)
    throw Error('基准或日期无效。');
  const pool = data.sectorNames ?? sectors;
  const points = buildTrail(data.prices[code], data.prices[base], data.dates, t);
  const {entered, streak} = trailSummary(points, t);
  return {code, name: labelFor(code, pool), points, entered, streak};
}

export function snapshot(data: MarketData, base: string, t: number, span: number): Snapshot {
  if (!indices[base] || !data.prices[base] || !data.dates[t] ||
      !Number.isInteger(t) || !periods[span] || t < 20 + Number(span)) throw Error('基准、日期或周期无效。');
  const pool = data.sectorNames ?? sectors;
  const current = [0, 0, 0, 0], past = [0, 0, 0, 0];
  const bench = data.prices[base];
  const rows: RotationRow[] = [], missing: MissingSymbol[] = [];
  // Current point uses t/t-5/t-20; comparison point uses t-span and its own
  // 5/20-day lookbacks. Both endpoints must exist for the same industry.
  const required = [...new Set([
    t, t - 5, t - 20, t - span, t - span - 5, t - span - 20
  ])].sort((a, b) => a - b);
  for (const [code, name] of Object.entries(pool)) {
    const asset = data.prices[code];
    if (!asset) continue;
    const absent = required.filter(i => !validPrice(asset[i]) || !validPrice(bench[i]));
    if (absent.length) {
      missing.push({code, name, dates: absent.map(i => data.dates[i])});
      continue;
    }
    const now = point(asset, bench, t)!, prev = point(asset, bench, t - span)!;
    const trail = buildTrail(asset, bench, data.dates, t);
    const {entered, streak} = trailSummary(trail, t);
    const {roundTrips, switches} = intervalStats(trail, t - span, t);
    current[now.q]++;
    past[prev.q]++;
    rows.push({
      name, code, ...now, prev, moved: prev.q !== now.q,
      distance: Math.hypot(now.x - prev.x, now.y - prev.y),
      entered: entered ?? data.dates[t], streak: streak || 1, roundTrips, switches,
      ...volumeStats(asset, data.turnovers?.[code], t)
    });
  }
  const movers = rows.filter(r => r.moved).sort((a, b) => b.distance - a.distance);
  return {date: data.dates[t], earlier: data.dates[t - span], base, span, rows, current, past, movers, missing};
}

export function indexStats(series: readonly (number | null)[] | undefined, t: number): IndexStats | null {
  if (!series) return null;
  const close = series[t];
  if (!validPrice(close)) return null;
  const prev = t > 0 ? series[t - 1] : undefined;
  const change = validPrice(prev) ? 100 * (close / prev - 1) : null;
  // A 60-day window containing any missing quote yields null rather than
  // averaging a shorter or non-contiguous slice.
  const ma = (i: number): number | null => {
    if (i < 59) return null;
    let sum = 0;
    for (let k = i - 59; k <= i; k++) {
      const v = series[k];
      if (!validPrice(v)) return null;
      sum += v;
    }
    return sum / 60;
  };
  const average = ma(t);
  const start = Math.max(0, t - 39);
  const trend = series.slice(start, t + 1);
  return {
    close, change, bias: average ? 100 * (close / average - 1) : null,
    trend, average: trend.map((_, i) => ma(start + i))
  };
}
