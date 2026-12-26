import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../src/shared/rotation.ts';
import * as V from '../../src/shared/volume.ts';
import {createDemo, createDemoMarket, demoTurnovers} from '../../src/shared/demo.ts';
import {visibleRows} from '../../src/lib/rows.ts';
import {daily, fuyao, tencent} from '../../server/providers.ts';
import type {GetJson} from '../../server/providers.ts';
import type {MarketData, RawSeries, RawTurnovers} from '../../src/shared/types.ts';

const almost = (x: number | null, y: number) => assert.ok(x !== null && Math.abs(x - y) < 1e-8, x + ' vs ' + y);
const now = Date.parse('2026-12-08T16:00:00+08:00');

test('turnover keeps zero and treats missing, NaN, negative and non-number values as null', () => {
  assert.equal(V.cleanTurnover(0), 0);
  assert.ok(Object.is(V.cleanTurnover(-0), 0));
  assert.equal(V.cleanTurnover(123.5), 123.5);
  for (const bad of [undefined, null, NaN, Infinity, -Infinity, -1, -0.01, '100', {}, [], true])
    assert.equal(V.cleanTurnover(bad), null);
  assert.equal(V.turnoverAt([0], 0), 0);
  assert.equal(V.turnoverAt([0, null, -3, NaN, 7], 0), 0);
  assert.equal(V.turnoverAt([0, null, -3, NaN, 7], 1), null);
  assert.equal(V.turnoverAt([0, null, -3, NaN, 7], 2), null);
  assert.equal(V.turnoverAt([0, null, -3, NaN, 7], 3), null);
  assert.equal(V.turnoverAt([0, null, -3, NaN, 7], 4), 7);
  assert.equal(V.turnoverAt(undefined, 0), null);
  assert.equal(V.turnoverAt([1, 2], -1), null);
  assert.equal(V.turnoverAt([1, 2], 2), null);
  assert.equal(V.turnoverAt([1, 2], 1.5), null);
});

test('20-day amount ratio uses the prior 20 sessions excluding today and rejects gaps or zero base', () => {
  const prior = Array(20).fill(100);
  almost(V.amountRatio([...prior, 250], 20), 2.5);
  // Today only enters as the numerator: the 20-day average is unchanged.
  almost(V.amountRatio([...prior, 1000], 20), 10);
  // Fewer than 20 prior sessions is not enough.
  assert.equal(V.amountRatio([...prior], 19), null);
  // Any missing / invalid day inside the prior 20 breaks the average.
  assert.equal(V.amountRatio([...prior.slice(0, 10), null, ...prior.slice(11), 250], 20), null);
  assert.equal(V.amountRatio([...prior.slice(0, 0), -1, ...prior.slice(1), 250], 20), null);
  assert.equal(V.amountRatio([...prior, NaN], 20), null);
  assert.equal(V.amountRatio([...prior, null], 20), null);
  assert.equal(V.amountRatio([...prior, -5], 20), null);
  // A zero average is never a denominator; zero today over a positive base is a real 0.
  assert.equal(V.amountRatio([...Array(20).fill(0), 50], 20), null);
  assert.equal(V.amountRatio([...prior, 0], 20), 0);
  // Data after t is ignored.
  almost(V.amountRatio([...prior, 250, 999999, null], 20), 2.5);
});

test('5-day turnover change compares the latest 5 sessions with the prior 5, including today', () => {
  const prior = [100, 100, 100, 100, 100];
  almost(V.amountChange([...prior, 100, 100, 100, 100, 200], 9), 20);
  // Today is included; extra values after t are ignored.
  almost(V.amountChange([...prior, 100, 100, 100, 100, 200, 1], 9), 20);
  almost(V.amountChange([...Array(5).fill(200), ...Array(5).fill(100)], 9), -50);
  // Fewer than 10 sessions is not enough.
  assert.equal(V.amountChange([...prior, 100, 100, 100, 100], 8), null);
  // A gap in either window yields null.
  const gapPrior: (number | null)[] = [...prior, 100, 100, 100, 100, 200];
  gapPrior[3] = null;
  assert.equal(V.amountChange(gapPrior, 9), null);
  const gapRecent: (number | null)[] = [...prior, 100, 100, 100, 100, 200];
  gapRecent[7] = NaN;
  assert.equal(V.amountChange(gapRecent, 9), null);
  const gapToday: (number | null)[] = [...prior, 100, 100, 100, 100, 200];
  gapToday[9] = null;
  assert.equal(V.amountChange(gapToday, 9), null);
  // Zero prior total is not a valid denominator; zero recent total over a positive base is -100%.
  assert.equal(V.amountChange([...Array(5).fill(0), ...Array(5).fill(100)], 9), null);
  assert.equal(V.amountChange([...prior, ...Array(5).fill(0)], 9), -100);
  assert.equal(V.amountChange([0, 0, 0, 0, 0, 1, 0, 0, 0, 0], 9), null);
});

test('volume signal rules are exact, boundary-inclusive and use no future data', () => {
  const priorPrices = Array.from({length: 20}, (_, i) => 100 + i); // 100..119
  const priorAmounts = Array(20).fill(100);
  const at = (prices: number[], amounts: (number | null)[]) => V.volumeSignal(prices, amounts, 20);

  // 放量突破: ratio >= 1.5, up day, close strictly above the prior 20-day high.
  assert.equal(at([...priorPrices, 120], [...priorAmounts, 200]), V.SIGNAL_BREAKOUT);
  assert.equal(at([...priorPrices, 120], [...priorAmounts, 150]), V.SIGNAL_BREAKOUT); // ratio = 1.5
  assert.equal(at([...priorPrices, 120], [...priorAmounts, 149]), null); // 1.49, up day, no rule
  assert.equal(at([...priorPrices, 119], [...priorAmounts, 200]), null); // flat close
  // 放量上涨 but an earlier close in the prior 20 days was higher: not a breakout.
  const pulledBack = Array(20).fill(100);
  pulledBack[10] = 130;
  pulledBack[19] = 105;
  assert.equal(at([...pulledBack, 106], [...Array(20).fill(100), 200]), null);
  assert.equal(at([...pulledBack, 131], [...Array(20).fill(100), 200]), V.SIGNAL_BREAKOUT);

  // 缩量回调: down day and ratio <= 0.8.
  assert.equal(at([...priorPrices, 110], [...priorAmounts, 80]), V.SIGNAL_PULLBACK); // ratio = 0.8
  assert.equal(at([...priorPrices, 110], [...priorAmounts, 81]), null); // 0.81, down day
  assert.equal(at([...priorPrices, 110], [...priorAmounts, 0]), V.SIGNAL_PULLBACK); // zero is kept

  // 量价背离: high volume down day, or low volume up day.
  assert.equal(at([...priorPrices, 110], [...priorAmounts, 150]), V.SIGNAL_DIVERGENCE); // 1.5, down
  assert.equal(at([...priorPrices, 110], [...priorAmounts, 250]), V.SIGNAL_DIVERGENCE);
  assert.equal(at([...Array(20).fill(100), 101], [...priorAmounts, 50]), V.SIGNAL_DIVERGENCE); // 0.5, up
  assert.equal(at([...Array(20).fill(100), 101], [...priorAmounts, 80]), V.SIGNAL_DIVERGENCE); // 0.8, up
  assert.equal(at([...Array(20).fill(100), 101], [...priorAmounts, 81]), null); // 0.81, up
  assert.equal(at([...priorPrices, 120], [...priorAmounts, 100]), null); // ratio 1.0, up
  assert.equal(at([...priorPrices, 119], [...priorAmounts, 50]), null); // flat close never signals

  // Missing or invalid inputs give null.
  const gapAmounts = [...priorAmounts];
  gapAmounts[5] = null;
  assert.equal(at([...priorPrices, 120], [...gapAmounts, 200]), null);
  assert.equal(at([...priorPrices, 120], [...priorAmounts, -50]), null);
  assert.equal(at([...priorPrices, 120], [...priorAmounts, NaN]), null);
  const flatPrices = Array(20).fill(100);
  assert.equal(at([...flatPrices, NaN], [...priorAmounts, 200]), null);
  const noPrev = [...flatPrices];
  noPrev[19] = null;
  assert.equal(at([...noPrev, 105], [...priorAmounts, 200]), null);
  const gapHigh = [...flatPrices];
  gapHigh[0] = null;
  assert.equal(at([...gapHigh, 105], [...priorAmounts, 200]), null);

  // Values after t never affect the signal at t.
  assert.equal(at([...priorPrices, 120, 1, 9999], [...priorAmounts, 200, 1, 0]),
    V.SIGNAL_BREAKOUT);
  assert.equal(V.volumeSignal([...priorPrices, 120], [...priorAmounts, 200], 19), null);
});

test('display helpers show a dash for missing values and keep zero and signs', () => {
  assert.equal(V.formatTurnover(null), '—');
  assert.equal(V.formatTurnover(NaN), '—');
  assert.equal(V.formatTurnover(0), '0.00 亿');
  assert.equal(V.formatTurnover(150000000), '1.50 亿');
  assert.equal(V.formatAmountRatio(null), '—');
  assert.equal(V.formatAmountRatio(0), '0.00');
  assert.equal(V.formatAmountRatio(1.234), '1.23');
  assert.equal(V.formatAmountChange(null), '—');
  assert.equal(V.formatAmountChange(0), '+0.00%');
  assert.equal(V.formatAmountChange(-12.5), '-12.50%');
});

test('align maps raw turnover by date, nulls invalid values and omits unavailable sources', () => {
  const days = Array.from({length: 41}, (_, i) => new Date(Date.UTC(2026, 2, 1 + i)).toISOString().slice(0, 10));
  const raw: RawSeries = {sh000300: {}, sh512690: {}, sh515170: {}};
  days.forEach((day, i) => {
    raw.sh000300[day] = 100 + i;
    raw.sh512690[day] = 200 + i;
    raw.sh515170[day] = 300 + i;
  });
  const turnovers: RawTurnovers = {
    sh512690: {
      [days[0]]: 0, [days[1]]: 123.5, [days[2]]: -1, [days[3]]: NaN, [days[4]]: 1e9,
      [days[10]]: '777' as unknown as number, [days[11]]: 777, '2020-01-01': 9e9
    },
    sh000300: {[days[0]]: 5e10}
  };
  const aligned = R.align(raw, days, undefined, turnovers);
  assert.deepEqual(aligned.dates, days);
  assert.equal(aligned.turnovers!.sh512690[0], 0);
  assert.equal(aligned.turnovers!.sh512690[1], 123.5);
  assert.equal(aligned.turnovers!.sh512690[2], null);
  assert.equal(aligned.turnovers!.sh512690[3], null);
  assert.equal(aligned.turnovers!.sh512690[4], 1e9);
  assert.equal(aligned.turnovers!.sh512690[5], null);
  assert.equal(aligned.turnovers!.sh512690[10], null); // non-number is rejected, not parsed
  assert.equal(aligned.turnovers!.sh512690[11], 777); // matched by date, not position
  assert.equal(aligned.turnovers!.sh000300[0], 5e10);
  assert.equal(aligned.turnovers!.sh000300[1], null);
  assert.equal(aligned.turnovers!.sh515170.length, 41);
  assert.ok(aligned.turnovers!.sh515170.every(v => v === null)); // absent code stays null
  assert.equal(aligned.turnovers!.sh512690.length, 41); // extra raw dates are ignored

  // No raw turnover (legacy data / Tencent) leaves the property absent.
  assert.equal('turnovers' in R.align(raw, days), false);
  // Raw turnover containing no valid value anywhere is treated as unavailable.
  const allInvalid = R.align(raw, days, undefined, {sh512690: {[days[0]]: -1, [days[1]]: NaN}});
  assert.equal('turnovers' in allInvalid, false);

  // CSV import never fabricates turnover.
  const csv = ['date,code,close', ...days.flatMap((day, i) => [
    `${day},000300.SH,${100 + i}`, `${day},512690.SH,${200 + i}`
  ])].join('\n');
  const imported = R.fromCSV(csv, days);
  assert.equal('turnovers' in imported, false);
  const row = R.snapshot(imported, R.baseCode, 40, 5).rows[0];
  assert.equal(row.turnover, null);
  assert.equal(row.amountRatio, null);
  assert.equal(row.amountChange, null);
  assert.equal(row.volumeSignal, null);
});

test('THS batch daily K supplies ETF and index turnover; Tencent leaves it unavailable', async () => {
  const base = createDemo();
  const special: Record<string, (i: number) => unknown> = {
    sh000300: i => {
      if (i === 0) return 0;
      if (i === 1) return -5;
      if (i === 2) return NaN;
      if (i === 3) return '123';
      if (i === 4) return null;
      if (i === 5) return 66;
      return 1e8 + i;
    },
    sh512690: i => 2e8 + i * 1000
  };
  const codeFromTicker = (ticker: string) => {
    const [num, exchange] = ticker.split('.');
    return exchange.toLowerCase() + num;
  };
  const mock: GetJson = async raw => {
    const ids = new URL(raw).searchParams.get('thscodes')!.split(',');
    return {
      code: 0, data: {
        interval: '1d', item: ids.map(thscode => {
          const code = codeFromTicker(thscode), pick = special[code];
          return {
            thscode, item: base.dates.map((day, i) => ({
              date_ms: Date.parse(day + 'T00:00:00+08:00'), close_price: base.prices[code][i],
              ...(pick ? {turnover: pick(i)} : {})
            }))
          };
        })
      }
    };
  };
  const out = await fuyao('test-only', mock, now);
  assert.deepEqual(out.dates, base.dates);
  assert.deepEqual(out.prices.sh000300, base.prices.sh000300);
  assert.equal(out.turnovers!.sh000300[0], 0);
  assert.equal(out.turnovers!.sh000300[1], null);
  assert.equal(out.turnovers!.sh000300[2], null);
  assert.equal(out.turnovers!.sh000300[3], null);
  assert.equal(out.turnovers!.sh000300[4], null);
  assert.equal(out.turnovers!.sh000300[5], 66);
  assert.equal(out.turnovers!.sh000300[6], 1e8 + 6);
  assert.equal(out.turnovers!.sh512690[0], 2e8);
  assert.equal(out.turnovers!.sh512690[139], 2e8 + 139000);
  assert.equal(out.turnovers!.sh515170.length, base.dates.length);
  assert.ok(out.turnovers!.sh515170.every(v => v === null)); // missing bar field stays null
  const snap = R.snapshot(out, R.baseCode, base.dates.length - 1, 5);
  assert.equal(snap.rows.length, 21); // missing turnover never removes a row
  const wine = snap.rows.find(r => r.code === 'sh512690')!;
  assert.equal(wine.turnover, 2e8 + 139000);
  assert.ok(wine.amountRatio !== null);

  // Bars without any turnover field publish no turnovers property (old API shape).
  const plain: GetJson = async raw => {
    const ids = new URL(raw).searchParams.get('thscodes')!.split(',');
    return {
      code: 0, data: {
        interval: '1d', item: ids.map(thscode => {
          const code = codeFromTicker(thscode);
          return {
            thscode, item: base.dates.map((day, i) => ({
              date_ms: Date.parse(day + 'T00:00:00+08:00'), close_price: base.prices[code][i]
            }))
          };
        })
      }
    };
  };
  const legacy = await fuyao('test-only', plain, now);
  assert.equal('turnovers' in legacy, false);
  assert.deepEqual(legacy, base);

  const tencentOut = await tencent(async url => {
    const key = new URL(url).searchParams.get('param')!.split(',')[0];
    const type = R.indices[key] ? 'day' : 'qfqday';
    return {data: {[key]: {[type]: base.dates.map((d, i) => [d, '1', String(base.prices[key][i])])}}};
  }, now);
  assert.deepEqual(tencentOut, base);
  assert.equal('turnovers' in tencentOut, false);
});

test('industry index sync carries turnover for the dynamic sector pool', async () => {
  const base = createDemo();
  const days = base.dates.slice(-70);
  const lastDay = days[days.length - 1];
  const at = Date.parse(lastDay + 'T15:10:00+08:00');
  const out = await daily('test-only', true, async raw => {
    const url = new URL(raw);
    if (url.pathname.endsWith('trading-days'))
      return {code: 0, data: {item: days.map(date => ({date: date.replaceAll('-', '')}))}};
    if (url.pathname.endsWith('ths-index-list'))
      return {code: 0, data: {item: [{thscode: '881101.TI', name: '示例行业'}]}};
    const ids = url.searchParams.get('thscodes')!.split(',');
    return {
      code: 0, data: {
        interval: '1d', item: ids.map(thscode => ({
          thscode, item: days.map((d, i) => ({
            date_ms: Date.parse(d + 'T00:00:00+08:00'), close_price: 100 + i,
            turnover: thscode === '881101.TI' ? 3e10 : 1e11
          }))
        }))
      }
    };
  }, at);
  assert.deepEqual(out.sectorNames, {ti881101: '示例行业'});
  assert.equal(out.dates.length, 70);
  assert.equal(out.turnovers!.ti881101[0], 3e10);
  assert.equal(out.turnovers!.sh000300[69], 1e11);
  const snap = R.snapshot(out, R.baseCode, 69, 5);
  assert.equal(snap.rows.length, 1);
  const row = snap.rows[0];
  assert.equal(row.code, 'ti881101');
  assert.equal(row.turnover, 3e10);
  almost(row.amountRatio, 1);
  almost(row.amountChange, 0);
});

test('demo turnover is deterministic, fixed-seed and leaves simulated prices unchanged', () => {
  const plain = createDemo();
  const demo = createDemoMarket();
  assert.deepEqual(Object.keys(plain), ['dates', 'prices']); // existing return shape kept
  assert.deepEqual(demo.prices, plain.prices);
  assert.deepEqual(demo.turnovers, demoTurnovers(plain.dates));
  assert.deepEqual(createDemoMarket().turnovers, demo.turnovers);
  assert.deepEqual(createDemo().prices, plain.prices); // repeat generation is stable
  for (const code of R.symbols) {
    const values: (number | null)[] = demo.turnovers![code];
    assert.ok(Array.isArray(values));
    assert.equal(values.length, plain.dates.length);
    assert.ok(values.every(v => typeof v === 'number' && Number.isInteger(v) && v >= 0));
  }
  const last = plain.dates.length - 1;
  const snap = R.snapshot(demo, R.baseCode, last, 5);
  assert.equal(snap.rows.length, 21);
  assert.ok(snap.rows.every(r => r.turnover !== null && r.amountRatio !== null && r.amountChange !== null));
  assert.ok(snap.rows.some(r => r.volumeSignal !== null));
  assert.ok(snap.rows.every(r => r.volumeSignal === null || V.volumeSignals.includes(r.volumeSignal)));

  // Demo prices themselves match when turnover is ignored by the snapshot.
  const baseSnap = R.snapshot(plain, R.baseCode, last, 5);
  assert.deepEqual(snap.rows.map(r => [r.code, r.x, r.y, r.prev.x, r.prev.y]),
    baseSnap.rows.map(r => [r.code, r.x, r.y, r.prev.x, r.prev.y]));
});

test('snapshot rows expose volume fields, keep nulls and never read future turnover', () => {
  const demo = createDemo(), t = demo.dates.length - 1;
  const plain = R.snapshot(demo, R.baseCode, t, 5);
  assert.ok(plain.rows.every(r =>
    r.turnover === null && r.amountRatio === null && r.amountChange === null && r.volumeSignal === null));

  const amounts: Record<string, (number | null)[]> = {};
  for (const code of Object.keys(demo.prices))
    amounts[code] = Array<number | null>(demo.dates.length).fill(null);
  amounts.sh512690 = Array.from({length: demo.dates.length}, (_, i) => i === t ? 250 : 100);
  amounts.sh515170 = Array<number | null>(demo.dates.length).fill(0);
  const gapped = Array<number | null>(demo.dates.length).fill(100);
  gapped[t - 3] = null;
  gapped[t] = 250;
  amounts.sz159766 = gapped;

  const data: MarketData = {...demo, turnovers: amounts};
  const snap = R.snapshot(data, R.baseCode, t, 5);
  assert.equal(snap.rows.length, 21);
  const by = (code: string) => {
    const row = snap.rows.find(r => r.code === code);
    assert.ok(row, 'missing row ' + code);
    return row;
  };
  const wine = by('sh512690');
  assert.equal(wine.turnover, 250);
  almost(wine.amountRatio, 2.5);
  almost(wine.amountChange, 30); // (4 * 100 + 250) / 500 - 1 = +30%
  assert.equal(wine.volumeSignal, V.volumeSignal(demo.prices.sh512690, amounts.sh512690, t));

  const zero = by('sh515170');
  assert.equal(zero.turnover, 0); // zero is kept
  assert.equal(zero.amountRatio, null); // zero prior mean is not a denominator
  assert.equal(zero.amountChange, null);
  assert.equal(zero.volumeSignal, null);

  const gap = by('sz159766');
  assert.equal(gap.turnover, 250);
  assert.equal(gap.amountRatio, null); // gap inside the prior 20 sessions
  assert.equal(gap.amountChange, null); // gap inside the latest 5 sessions
  assert.equal(gap.volumeSignal, null);

  const untouched = by('sz159996');
  assert.equal(untouched.turnover, null);
  assert.equal(untouched.amountRatio, null);
  assert.equal(untouched.amountChange, null);
  assert.equal(untouched.volumeSignal, null);

  // Overwriting every turnover after the snapshot day leaves the snapshot unchanged.
  const t0 = t - 10;
  const full = R.snapshot(data, R.baseCode, t0, 5);
  const tampered: Record<string, (number | null)[]> = {};
  for (const [code, values] of Object.entries(amounts))
    tampered[code] = values.map((value, i) => i > t0 ? 8e9 : value);
  assert.deepEqual(R.snapshot({...demo, turnovers: tampered}, R.baseCode, t0, 5), full);
  assert.equal(full.rows.find(r => r.code === 'sh512690')!.turnover, 100);
  assert.equal(full.rows.find(r => r.code === 'sz159996')!.turnover, null);
  // At t0 the constant 100/100/100 series gives ratio 1 and zero change.
  almost(full.rows.find(r => r.code === 'sh512690')!.amountRatio, 1);
  almost(full.rows.find(r => r.code === 'sh512690')!.amountChange, 0);
});

test('table sorting puts missing turnover and amount ratio last in both directions', () => {
  const demo = createDemo(), t = demo.dates.length - 1;
  const constant = (last: number, prior = 100) => {
    const values = Array(demo.dates.length).fill(prior);
    values[t] = last;
    return values;
  };
  const turnovers: Record<string, (number | null)[]> = {
    sh512690: constant(300), sh515170: constant(0, 0), sz159996: constant(50), sz159865: constant(100)
  };
  const snap = R.snapshot({...demo, turnovers}, R.baseCode, t, 5);
  const base = {filter: null, movedOnly: false, query: ''};

  const turnoverDesc = visibleRows(snap, {...base, sort: 'turnover', descending: true});
  assert.deepEqual(turnoverDesc.slice(0, 4).map(r => r.code), ['sh512690', 'sz159865', 'sz159996', 'sh515170']);
  assert.ok(turnoverDesc.slice(4).every(r => r.turnover === null));
  assert.equal(turnoverDesc.length, 21);

  const turnoverAsc = visibleRows(snap, {...base, sort: 'turnover', descending: false});
  assert.deepEqual(turnoverAsc.slice(0, 4).map(r => r.code), ['sh515170', 'sz159996', 'sz159865', 'sh512690']);
  assert.ok(turnoverAsc.slice(4).every(r => r.turnover === null));

  const ratioDesc = visibleRows(snap, {...base, sort: 'amountRatio', descending: true});
  assert.deepEqual(ratioDesc.slice(0, 3).map(r => r.code), ['sh512690', 'sz159865', 'sz159996']);
  assert.ok(ratioDesc.slice(3).every(r => r.amountRatio === null));
  assert.equal(ratioDesc.length, 21);

  const ratioAsc = visibleRows(snap, {...base, sort: 'amountRatio', descending: false});
  assert.deepEqual(ratioAsc.slice(0, 3).map(r => r.code), ['sz159996', 'sz159865', 'sh512690']);
  assert.ok(ratioAsc.slice(3).every(r => r.amountRatio === null));

  // Existing sorts still work and filters apply before sorting.
  const existing = visibleRows(snap, {...base, sort: 'x', descending: true});
  assert.equal(existing.length, 21);
  const moved = visibleRows(snap, {...base, movedOnly: true, sort: 'turnover', descending: true});
  assert.ok(moved.length > 0 && moved.every(r => r.moved));
  assert.deepEqual(moved.slice(0, 3).map(r => r.code), ['sh512690', 'sz159996', 'sh515170']);
  assert.ok(moved.slice(3).every(r => r.turnover === null));
});
