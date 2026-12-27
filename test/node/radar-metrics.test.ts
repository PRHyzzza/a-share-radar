import test from 'node:test';
import assert from 'node:assert/strict';
import {loadMetrics} from '../../server/radar-metrics.ts';
import {shDate} from '../../server/providers.ts';
import type {GetJson} from '../../server/providers.ts';

const DAY = 86400000;
const TARGET = '2026-06-30';
const NOW = Date.parse(TARGET + 'T16:00:00+08:00');

const almost = (actual: number | null, expected: number) =>
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-8, actual + ' vs ' + expected);

function tradingDays(count: number, end = TARGET): string[] {
  const out: string[] = [];
  for (let ms = Date.parse(end + 'T00:00:00Z'); out.length < count; ms -= DAY) {
    const day = new Date(ms);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) out.push(day.toISOString().slice(0, 10));
  }
  return out.reverse();
}

type Bar = {close?: number; turnover?: unknown; omit?: boolean};
type Spec = (i: number) => Bar | undefined;
type Inspect = (url: URL) => void;

function mock(calendar: string[], series: Record<string, Spec | null>, inspect?: Inspect): GetJson {
  return async (raw, headers) => {
    assert.equal(headers['X-api-key'], 'test-only');
    assert.ok(!raw.includes('test-only'));
    const url = new URL(raw);
    assert.equal(url.origin, 'https://fuyao.aicubes.cn');
    inspect?.(url);
    if (url.pathname === '/api/a-share/calendar/trading-days') {
      return {code: 0, data: {item: calendar.map(date => ({
        date: date.replaceAll('-', ''), date_ms: Date.parse(date + 'T00:00:00+08:00')
      }))}};
    }
    assert.equal(url.pathname, '/api/a-share-index/prices/historical-batch');
    assert.equal(url.searchParams.get('interval'), '1d');
    const start = Number(url.searchParams.get('start')), end = Number(url.searchParams.get('end'));
    const ids = url.searchParams.get('thscodes')!.split(',');
    return {
      code: 0, data: {
        interval: '1d', item: ids.flatMap(thscode => {
          const code = thscode.slice(-2).toLowerCase() + thscode.slice(0, 6);
          const spec = series[code];
          if (!spec) return [];
          const bars: {date_ms: number; close_price: number | undefined; turnover?: unknown}[] = [];
          for (let i = 0; i < calendar.length; i++) {
            const bar = spec(i);
            if (!bar || bar.omit) continue;
            const dateMs = Date.parse(calendar[i] + 'T00:00:00+08:00');
            if (dateMs < start || dateMs > end) continue;
            bars.push({
              date_ms: dateMs, close_price: bar.close,
              ...('turnover' in bar ? {turnover: bar.turnover} : {})
            });
          }
          return [{thscode, item: bars}];
        })
      }
    };
  };
}

test('loadMetrics uses one calendar and one CSI300+sector batch, relative to CSI300', async () => {
  const dates = tradingDays(25), t = dates.length - 1;
  const targetMs = Date.parse(TARGET + 'T00:00:00+08:00');
  const calls: string[] = [];
  const bench = (i: number) => i === t ? 110 : i === t - 5 ? 105 : 100;
  const asset = (i: number) => i === t ? 121 : i === t - 5 ? 110 : 100;
  const result = await loadMetrics('test-only', ['ti881101', 'ti881102'], TARGET, mock(dates, {
    sh000300: i => ({close: bench(i), turnover: 100}),
    ti881101: i => ({close: asset(i), turnover: i >= t - 4 ? 150 : 100}),
    ti881102: i => ({close: 2 * bench(i), turnover: 100})
  }, url => {
    calls.push(url.pathname);
    if (url.pathname.endsWith('trading-days')) {
      assert.equal(url.searchParams.get('start_date'), shDate(targetMs - 79 * DAY).replaceAll('-', ''));
      assert.equal(url.searchParams.get('end_date'), TARGET.replaceAll('-', ''));
    } else {
      assert.equal(url.searchParams.get('thscodes'), '000300.SH,881101.TI,881102.TI');
      const start = Number(url.searchParams.get('start')), end = Number(url.searchParams.get('end'));
      assert.ok(start <= targetMs - 20 * DAY && end >= targetMs && end <= NOW);
      assert.ok(end - start <= 80 * DAY);
    }
  }), NOW);
  assert.deepEqual(calls, ['/api/a-share/calendar/trading-days', '/api/a-share-index/prices/historical-batch']);
  assert.deepEqual(result.map(r => [r.code, r.date]), [['ti881101', TARGET], ['ti881102', TARGET]]);
  const [a, b] = result;
  almost(a.excess, 100 * (121 / 110 - 110 / 105));
  assert.equal(a.quadrant, '领先');
  almost(a.amountChange, 50);
  assert.equal(b.excess, 0);
  assert.equal(b.quadrant, '领先');
  assert.equal(b.amountChange, 0);
});

test('missing days, latest prices and whole sectors stay null without affecting others', async () => {
  const dates = tradingDays(30), t = dates.length - 1;
  const plain = (i: number): Bar => ({close: i === t ? 110 : 100, turnover: 100});
  const codes = ['ti881101', 'ti881102', 'ti881103', 'ti881104', 'ti881105', 'ti881106', 'ti881107'];
  const result = await loadMetrics('test-only', codes, TARGET, mock(dates, {
    sh000300: () => ({close: 100, turnover: 100}),
    ti881101: i => ({close: i === t ? 110 : 100, turnover: i >= t - 4 ? 200 : 100}),
    ti881102: i => i === t ? undefined : {close: 100, turnover: 100},
    ti881103: i => i === t - 3 ? {omit: true} : plain(i),
    ti881104: i => i === t - 20 ? {omit: true} : plain(i),
    ti881105: i => i === t - 5 ? {omit: true} : plain(i),
    ti881106: null,
    ti881107: () => undefined
  }), NOW);
  assert.deepEqual(result.map(r => r.code), codes);
  const [ok, missingLatest, gap, no20, no5, noGroup, empty] = result;
  almost(ok.excess, 10);
  assert.equal(ok.quadrant, '领先');
  almost(ok.amountChange, 100);
  almost(gap.excess, 10);
  assert.equal(gap.quadrant, '领先');
  assert.equal(gap.amountChange, null);
  almost(no20.excess, 10);
  assert.equal(no20.quadrant, null);
  assert.equal(no20.amountChange, 0);
  for (const row of [missingLatest, no5, noGroup, empty])
    assert.deepEqual([row.excess, row.quadrant, row.amountChange], [null, null, null]);
});

test('5-day excess and amountChange work before 20 sessions exist', async () => {
  const ten = tradingDays(10), t = ten.length - 1;
  const [row] = await loadMetrics('test-only', ['ti881101'], TARGET, mock(ten, {
    sh000300: () => ({close: 100, turnover: 100}),
    ti881101: i => ({close: i === t ? 110 : 100, turnover: i >= t - 4 ? 200 : 100})
  }), NOW);
  almost(row.excess, 10);
  assert.equal(row.quadrant, null);
  almost(row.amountChange, 100);

  const six = tradingDays(6), t6 = six.length - 1;
  const [short] = await loadMetrics('test-only', ['ti881101'], TARGET, mock(six, {
    sh000300: () => ({close: 100, turnover: 100}),
    ti881101: i => ({close: i === t6 ? 110 : 100, turnover: 100})
  }), NOW);
  almost(short.excess, 10);
  assert.equal(short.quadrant, null);
  assert.equal(short.amountChange, null);
});

test('missing benchmark quotes or series fail relative fields without shifting dates', async () => {
  const dates = tradingDays(25), t = dates.length - 1;
  const sector = (i: number): Bar => ({close: i === t ? 110 : 100, turnover: i >= t - 4 ? 150 : 100});
  for (const base of [
    (i: number) => i === t ? undefined : {close: 100, turnover: 100},
    (i: number) => i === t - 5 ? undefined : {close: 100, turnover: 100}
  ]) {
    const [row] = await loadMetrics('test-only', ['ti881101'], TARGET, mock(dates, {
      sh000300: base, ti881101: sector
    }), NOW);
    assert.equal(row.excess, null);
    assert.equal(row.quadrant, null);
    almost(row.amountChange, 50);
  }
  for (const base of [null, () => undefined] as (Spec | null)[]) {
    await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mock(dates, {
      sh000300: base, ti881101: sector
    }), NOW), /沪深300/);
  }
});

test('zero turnover is kept while invalid or missing turnover stays null', async () => {
  const dates = tradingDays(21), t = dates.length - 1;
  const codes = ['ti881101', 'ti881102', 'ti881103', 'ti881104', 'ti881105'];
  const result = await loadMetrics('test-only', codes, TARGET, mock(dates, {
    sh000300: () => ({close: 100, turnover: 100}),
    ti881101: i => ({close: 100, turnover: i >= t - 4 ? 0 : 100}),
    ti881102: i => ({close: 100, turnover: i >= t - 4 ? 100 : 0}),
    ti881103: i => ({close: 100, turnover: i === t - 2 ? -1 : 100}),
    ti881104: () => ({close: 100}),
    ti881105: i => ({close: 100, turnover: i === t ? NaN : 100})
  }), NOW);
  for (const row of result) {
    assert.equal(row.excess, 0);
    assert.equal(row.quadrant, '领先');
  }
  almost(result[0].amountChange, -100);
  for (const row of result.slice(1))
    assert.equal(row.amountChange, null);
});

test('loadMetrics validates codes, dates and the completed-session range', async () => {
  const noCall: GetJson = async () => assert.fail('should not call API');
  for (const codes of [[], Array.from({length: 10}, (_, i) => 'ti' + (881101 + i))])
    await assert.rejects(loadMetrics('test-only', codes, TARGET, noCall, NOW), /1 至 9/);
  for (const code of ['sh512690', 'ti12345', 'ti1234567', 'TI881101', 'ti88110a', ' 881101'])
    await assert.rejects(loadMetrics('test-only', [code], TARGET, noCall, NOW), /代码无效/);
  await assert.rejects(loadMetrics('test-only', ['ti881101', 'ti881101'], TARGET, noCall, NOW), /重复/);
  for (const date of ['2026-02-30', '20260630', '2026-6-3'])
    await assert.rejects(loadMetrics('test-only', ['ti881101'], date, noCall, NOW), /日期无效/);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], '2026-07-01', noCall, NOW), /晚于/);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, noCall,
    Date.parse(TARGET + 'T14:59:00+08:00')), /晚于/);
  await assert.rejects(loadMetrics('', ['ti881101'], TARGET, noCall, NOW), /未配置/);

  const calls: string[] = [];
  const calendar = tradingDays(10).slice(0, -1);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mock(calendar, {
    sh000300: () => ({close: 100, turnover: 100})
  }, url => calls.push(url.pathname)), NOW), /交易日/);
  assert.deepEqual(calls, ['/api/a-share/calendar/trading-days']);
});

test('loadMetrics rejects malformed responses, dates, prices and out-of-range bars', async () => {
  const dates = tradingDays(25);
  const okGet = mock(dates, {
    sh000300: i => ({close: 100 + i, turnover: 100}),
    ti881101: i => ({close: 100 + i, turnover: 100})
  });
  const mutate = (fn: (raw: string, body: any) => void): GetJson => async (raw, headers, signal) => {
    const body = await okGet(raw, headers, signal);
    fn(raw, body);
    return body;
  };
  const isCalendar = (raw: string) => raw.includes('trading-days');
  const group = (body: any, thscode: string) =>
    body.data.item.find((g: any) => g.thscode === thscode);

  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
    if (!isCalendar(raw)) body.data.item.push(group(body, '881101.TI'));
  }), NOW), /分组重复/);

  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
    if (isCalendar(raw)) body.data.item = {};
  }), NOW), /交易日历响应格式/);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
    if (isCalendar(raw)) body.data.item[0].date_ms += DAY;
  }), NOW), /交易日历日期无效/);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
    if (!isCalendar(raw)) body.data.interval = '1m';
  }), NOW), /日线格式/);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
    if (!isCalendar(raw)) body.data.item = {};
  }), NOW), /日线格式/);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
    if (!isCalendar(raw)) group(body, '881101.TI').item = {};
  }), NOW), /日线格式/);
  for (const dateMs of [NaN, 1.5, 0, Date.parse('2026-07-01T00:00:00+08:00')])
    await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
      if (!isCalendar(raw)) group(body, '000300.SH').item[0].date_ms = dateMs;
    }), NOW), /日线时间无效|超出请求范围/);
  for (const close of [0, -1, NaN, '100'])
    await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
      if (!isCalendar(raw)) group(body, '000300.SH').item[0].close_price = close;
    }), NOW), /无效价格/);
  await assert.rejects(loadMetrics('test-only', ['ti881101'], TARGET, mutate((raw, body) => {
    if (!isCalendar(raw)) {
      const bars = group(body, '000300.SH').item;
      bars.push({...bars[0]});
    }
  }), NOW), /重复/);
});
