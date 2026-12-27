import {fuyaoData, parseTradingDates, shDate, windowAt} from './providers.ts';
import type {GetJson} from './providers.ts';
import {baseCode, groups, point, validDate} from '../src/shared/rotation.ts';
import {amountChange, cleanTurnover} from '../src/shared/volume.ts';
import type {RadarMetric} from '../src/shared/radar.ts';

const DAY = 86400000;
const ticker = (code: string) => code.slice(2) + '.' + code.slice(0, 2).toUpperCase();
const compact = (time: number) => shDate(time).replaceAll('-', '');
const clean = (v: number) => Math.abs(v) < 1e-9 ? 0 : v;
const validClose = (v: number | null | undefined): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;

interface Bars {
  prices: Record<string, number>;
  turnovers: Record<string, number | null>;
}

function readBars(group: any, start: number, end: number): Bars | null {
  if (!Array.isArray(group?.item)) throw Error('同花顺指数日线格式异常。');
  if (!group.item.length) return null;
  const prices: Record<string, number> = {}, turnovers: Record<string, number | null> = {};
  for (const bar of group.item) {
    if (!Number.isSafeInteger(bar?.date_ms) || bar.date_ms < start || bar.date_ms > end)
      throw Error('日线时间无效或超出请求范围。');
    const day = shDate(bar.date_ms);
    if (!validDate(day) || !Number.isFinite(bar.close_price) || bar.close_price <= 0 ||
        Object.hasOwn(prices, day))
      throw Error('行情中有异常日期、重复记录或无效价格。');
    prices[day] = bar.close_price;
    turnovers[day] = cleanTurnover(bar.turnover);
  }
  return {prices, turnovers};
}

export async function loadMetrics(key: string, codes: string[], date: string,
  get?: GetJson, now = Date.now()): Promise<RadarMetric[]> {
  if (!Array.isArray(codes) || codes.length < 1 || codes.length > 9)
    throw Error('请选择 1 至 9 个板块代码。');
  if (codes.some(code => typeof code !== 'string' || !/^ti\d{6}$/.test(code)))
    throw Error('板块指数代码无效。');
  if (new Set(codes).size !== codes.length) throw Error('板块代码不能重复。');
  if (!validDate(date)) throw Error('日期无效，请使用 YYYY-MM-DD。');
  const latest = windowAt(now).end;
  if (date > shDate(latest)) throw Error('日期晚于可用交易日范围。');

  // 80 calendar days ending at the target session (inclusive).
  const target = Date.parse(date + 'T00:00:00+08:00');
  const start = target - 79 * DAY;
  const end = Math.min(target + DAY - 1, latest);

  const calendar = await fuyaoData(key, 'a-share/calendar/trading-days',
    {start_date: compact(start), end_date: compact(end)}, '交易日历', AbortSignal.timeout(25000), get);
  if (!Array.isArray(calendar?.item)) throw Error('同花顺交易日历响应格式异常。');
  const dates = parseTradingDates(calendar).filter(day => day >= shDate(start) && day <= date);
  if (!dates.length) throw Error('交易日历无可用交易日。');
  if (dates[dates.length - 1] !== date) throw Error('目标日期不是交易日。');

  const tickers = [baseCode, ...codes];
  const batch = await fuyaoData(key, 'a-share-index/prices/historical-batch', {
    interval: '1d', start: String(start), end: String(end),
    thscodes: tickers.map(ticker).join(',')
  }, '指数', AbortSignal.timeout(25000), get);
  if (!Array.isArray(batch?.item) || (batch.interval !== undefined && batch.interval !== '1d'))
    throw Error('同花顺指数日线格式异常。');

  const series: Record<string, (number | null)[]> = {};
  const turnovers: Record<string, (number | null)[]> = {};
  for (const code of tickers) {
    const matches = batch.item.filter((g: any) => g?.thscode === ticker(code));
    if (matches.length > 1) throw Error('指数日线分组重复。');
    const group = matches[0];
    const bars = group ? readBars(group, start, end) : null;
    if (!bars && code === baseCode) throw Error('缺少基准沪深300（000300.SH）的日线。');
    series[code] = dates.map(day => bars?.prices[day] ?? null);
    turnovers[code] = dates.map(day => bars?.turnovers[day] ?? null);
  }

  const t = dates.length - 1, bench = series[baseCode];
  return codes.map(code => {
    const asset = series[code];
    const a0 = asset[t], a5 = asset[t - 5], b0 = bench[t], b5 = bench[t - 5];
    const excess = validClose(a0) && validClose(a5) && validClose(b0) && validClose(b5)
      ? clean(100 * (a0 / a5 - b0 / b5)) : null;
    const p = point(asset, bench, t);
    return {
      code, date, excess,
      quadrant: p ? groups[p.q] : null,
      amountChange: amountChange(turnovers[code], t)
    };
  });
}
