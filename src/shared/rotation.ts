// The calculation layer has no DOM or network dependencies.
// It is shared by the browser app and the local Node.js server.
import type {IndexStats, MarketData, Point, RawSeries, RotationRow, Snapshot} from './types.ts';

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

export function symbolFor(raw: string): string | undefined {
  const key = raw.toLowerCase();
  return symbols.find(k => k === key || k.slice(2) === key ||
    k.slice(2) + '.' + k.slice(0, 2) === key);
}

// Each series is keyed by date. Require a common calendar so a missing quote
// cannot silently turn a five-session comparison into a six-session one.
export function align(series: RawSeries): MarketData {
  if (!series[baseCode]) throw Error('缺少基准沪深300（000300）的日线。');
  const codes = symbols.filter(code => Object.hasOwn(series, code));
  if (!codes.some(c => sectors[c])) throw Error('需要至少一只行业 ETF 的日线。');
  const dates = Object.keys(series[baseCode]).filter(day =>
    codes.every(c => Object.hasOwn(series[c], day))).sort().slice(-500);
  if (dates.length <= historySize) throw Error('各标的需要至少 41 个共同交易日，当前仅有 ' + dates.length + ' 个。');
  if (!dates.every(validDate)) throw Error('日期无效，请使用 YYYY-MM-DD。');
  const prices: Record<string, number[]> = {};
  for (const c of codes) {
    prices[c] = dates.map(d => series[c][d]);
    if (!prices[c].every(n => Number.isFinite(n) && n > 0))
      throw Error(names[c] + ' 有无效收盘价。');
  }
  return {dates, prices};
}

export function fromCSV(text: string): MarketData {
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
    const code = symbolFor(raw);
    const line = '第 ' + (i + 1) + ' 行';
    if (!code) throw Error(line + '的代码不在观察池中，请查看指标说明。');
    if (!validDate(day)) throw Error(line + '日期无效，应为 YYYY-MM-DD。');
    const price = Number(value);
    if (!(Number.isFinite(price) && price > 0)) throw Error(line + '的收盘价必须为正数。');
    series[code] ??= {};
    if (Object.hasOwn(series[code], day)) throw Error(line + '有重复的日期和代码。');
    series[code][day] = price;
  }
  return align(series);
}

const clean = (v: number) => Math.abs(v) < 1e-9 ? 0 : v;

export function point(asset: number[], bench: number[], t: number): Point {
  const x = clean(100 * (asset[t] / asset[t - 20] / (bench[t] / bench[t - 20]) - 1));
  const y = clean(100 * (asset[t] / asset[t - 5] - bench[t] / bench[t - 5]));
  return {x, y, q: quadrant(x, y)};
}

export function snapshot(data: MarketData, base: string, t: number, span: number): Snapshot {
  if (!indices[base] || !data.prices[base] || !data.dates[t] ||
      !Number.isInteger(t) || !periods[span] || t < 20 + Number(span)) throw Error('基准、日期或周期无效。');
  const current = [0, 0, 0, 0], past = [0, 0, 0, 0], bench = data.prices[base];
  const rows: RotationRow[] = Object.keys(sectors).filter(c => data.prices[c]).map(code => {
    const asset = data.prices[code];
    const now = point(asset, bench, t), prev = point(asset, bench, t - span);
    current[now.q]++;
    past[prev.q]++;
    return {
      name: sectors[code], code, ...now, prev, moved: prev.q !== now.q,
      distance: Math.hypot(now.x - prev.x, now.y - prev.y)
    };
  });
  const movers = rows.filter(r => r.moved).sort((a, b) => b.distance - a.distance);
  return {date: data.dates[t], earlier: data.dates[t - span], base, span, rows, current, past, movers};
}

export function indexStats(series: number[] | undefined, t: number): IndexStats | null {
  if (!series) return null;
  const close = series[t], change = 100 * (close / series[t - 1] - 1);
  const ma = (i: number) => i < 59 ? null : series.slice(i - 59, i + 1).reduce((a, b) => a + b, 0) / 60;
  const average = ma(t);
  const start = Math.max(0, t - 39);
  const trend = series.slice(start, t + 1);
  return {
    close, change, bias: average ? 100 * (close / average - 1) : null,
    trend, average: trend.map((_, i) => ma(start + i))
  };
}
