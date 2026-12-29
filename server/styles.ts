import {fuyaoData, parseTradingDates, shDate, windowAt, type GetJson} from './providers.ts';
import {styleNames, type StyleData} from '../src/shared/style-data.ts';

export async function styleCalendar(key: string, get?: GetJson, now = Date.now(), signal = AbortSignal.timeout(15000)) {
  const {start, end} = windowAt(now);
  const calendar = await fuyaoData(key, 'a-share/calendar/trading-days', {
    start_date: shDate(start).replaceAll('-', ''), end_date: shDate(end).replaceAll('-', '')
  }, '交易日历', signal, get);
  const dates = parseTradingDates(calendar).filter(d => d >= shDate(start) && d <= shDate(end));
  if (dates.length < 2) throw Error('市场风格缺少可用的交易日历。');
  return dates;
}

export async function loadStyles(key: string, get?: GetJson, now = Date.now()): Promise<StyleData> {
  const {start, end} = windowAt(now);
  const signal = AbortSignal.timeout(30000);
  const dates = await styleCalendar(key, get, now, signal);
  const codes = Object.keys(styleNames);
  const result = await fuyaoData(key, 'a-share-index/prices/historical-batch', {
    thscodes: codes.join(','), interval: '1d', start: String(start), end: String(end)
  }, '风格指数日线', signal, get);
  if (!Array.isArray(result?.item) || (result.interval != null && result.interval !== '1d'))
    throw Error('风格指数日线格式异常。');
  const prices: StyleData['prices'] = {};
  for (const code of codes) {
    const groups = result.item.filter((g: any) => g?.thscode === code);
    if (groups.length > 1 || (groups.length && !Array.isArray(groups[0].item)))
      throw Error('风格指数日线分组异常。');
    const values = new Map<string, number | null>();
    for (const bar of groups[0]?.item ?? []) {
      if (!Number.isSafeInteger(bar?.date_ms) || bar.date_ms < start || bar.date_ms > end)
        throw Error('风格指数日线时间超出请求范围。');
      const day = shDate(bar.date_ms);
      if (values.has(day)) throw Error('风格指数日线日期重复。');
      const price = bar.close_price;
      values.set(day, Number.isFinite(price) && price > 0 ? price : null);
    }
    prices[code] = dates.map(d => values.get(d) ?? null);
  }
  if (!codes.some(code => prices[code].some(p => p !== null))) throw Error('未获取到风格指数日线。');
  return {dates, prices};
}
