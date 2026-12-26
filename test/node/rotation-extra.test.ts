import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../../src/shared/rotation.ts';
import {createDemo} from '../../src/shared/demo.ts';
import type {MarketData, RawSeries} from '../../src/shared/types.ts';

const demo = createDemo(), t = demo.dates.length - 1;

function rawFrom(data: MarketData): RawSeries {
  const raw: RawSeries = {};
  for (const [code, prices] of Object.entries(data.prices)) {
    const row: Record<string, number> = {};
    data.dates.forEach((day, i) => {
      const value = prices[i];
      if (value != null) row[day] = value;
    });
    raw[code] = row;
  }
  return raw;
}

const validDays = (count: number, start = Date.UTC(2026, 0, 1)) =>
  Array.from({length: count}, (_, i) => new Date(start + i * 86400000).toISOString().slice(0, 10));

test('One ETF missing a middle quote leaves indices and other sectors unchanged', () => {
  const raw = rawFrom(demo);
  const missingDay = demo.dates[t - 5];
  delete raw.sh512690[missingDay];
  const aligned = R.align(raw, demo.dates);
  assert.deepEqual(aligned.dates, demo.dates);
  assert.equal(aligned.prices.sh512690[demo.dates.indexOf(missingDay)], null);

  for (const code of Object.keys(R.indices))
    assert.deepEqual(aligned.prices[code], demo.prices[code]);
  for (const code of Object.keys(R.sectors))
    if (code !== 'sh512690') assert.deepEqual(aligned.prices[code], demo.prices[code]);
  for (const code of Object.keys(R.indices)) {
    const before = R.indexStats(demo.prices[code], t);
    const after = R.indexStats(aligned.prices[code], t);
    assert.deepEqual(after, before);
    assert.notEqual(after!.change, null);
  }

  const full = R.snapshot(demo, R.baseCode, t, 5);
  const snap = R.snapshot(aligned, R.baseCode, t, 5);
  assert.equal(snap.rows.length, 20);
  assert.equal(snap.rows.some(r => r.code === 'sh512690'), false);
  assert.deepEqual(snap.missing, [{code: 'sh512690', name: '白酒', dates: [missingDay]}]);
  for (const row of snap.rows) {
    const expected = full.rows.find(r => r.code === row.code);
    assert.ok(expected);
    assert.deepEqual(row, expected);
  }
  assert.equal(snap.current.reduce((a, b) => a + b, 0), 20);
  assert.equal(snap.past.reduce((a, b) => a + b, 0), 20);
  assert.deepEqual(snap.movers.map(r => r.code), full.movers.filter(r => r.code !== 'sh512690').map(r => r.code));
});

test('Missing comparison-day quotes exclude the sector from both current and past counts', () => {
  const raw = rawFrom(demo);
  const missingDay = demo.dates[t - 10];
  delete raw.sh515170[missingDay];
  const aligned = R.align(raw);
  const snap = R.snapshot(aligned, R.baseCode, t, 5);
  assert.equal(snap.rows.some(r => r.code === 'sh515170'), false);
  assert.deepEqual(snap.missing, [{code: 'sh515170', name: '食品饮料', dates: [missingDay]}]);
  assert.equal(snap.rows.length + snap.missing.length, Object.keys(R.sectors).length);
  assert.equal(snap.current.reduce((a, b) => a + b, 0), snap.rows.length);
  assert.equal(snap.past.reduce((a, b) => a + b, 0), snap.rows.length);
});

test('indexStats hides change without a previous quote and does not bridge MA gaps', () => {
  const s: (number | null)[] = Array.from({length: 110}, (_, i) => 100 + i);
  s[5] = null;
  const stats = R.indexStats(s, 100)!;
  assert.equal(stats.close, 200);
  assert.ok(Math.abs(stats.change! - 100 * (200 / 199 - 1)) < 1e-9);
  assert.equal(stats.average[3], null); // window 5..64 contains the gap
  assert.equal(stats.average[4], 135.5); // window 6..65 is complete again
  assert.equal(stats.trend[3], 164);
  assert.equal(stats.bias !== null, true);

  s[99] = null;
  const broken = R.indexStats(s, 100)!;
  assert.equal(broken.change, null);
  assert.equal(broken.bias, null);
  assert.equal(broken.average[39], null);
  assert.equal(R.indexStats(s, 5), null);
});

test('align clips a supplied calendar to the benchmark range and only trims unstarted days', () => {
  const days = validDays(43);
  const raw: RawSeries = {sh000300: {}, sh512690: {}, sh515170: {}};
  days.forEach((day, i) => {
    if (i !== 20) raw.sh000300[day] = 100 + i;
    if (i >= 2) raw.sh512690[day] = 200 + i;
    if (i >= 2 && i !== 10) raw.sh515170[day] = 300 + i;
  });
  const calendar = ['2025-12-25', ...days, '2026-03-01'];
  const aligned = R.align(raw, calendar);
  assert.deepEqual(aligned.dates, days.slice(2));
  assert.equal(aligned.dates.length, 41);
  const at = (day: string) => aligned.dates.indexOf(day);
  assert.equal(aligned.prices.sh000300[at(days[5])], 105);
  assert.equal(aligned.prices.sh000300[at(days[20])], null);
  assert.equal(aligned.prices.sh512690[at(days[10])], 210);
  assert.equal(aligned.prices.sh515170[at(days[10])], null);
  assert.equal('sectorNames' in aligned, false);

  // Without a calendar the axis is the benchmark's own rows, so the interior
  // missing benchmark day cannot fill in and fewer than 41 days remain.
  assert.throws(() => R.align(raw), /41/);

  // A leading benchmark day is kept as soon as one industry has started.
  const days41 = days.slice(0, 41);
  const early: RawSeries = {sh000300: {}, sh512690: {}, sh515170: {}};
  days41.forEach((day, i) => {
    early.sh000300[day] = 100;
    early.sh512690[day] = 200;
    if (i >= 2) early.sh515170[day] = 300;
  });
  const kept = R.align(early);
  assert.deepEqual(kept.dates, days41);
  assert.equal(kept.prices.sh515170[0], null);
  assert.equal(kept.prices.sh515170[2], 300);
  assert.throws(() => R.align(early, days41.slice(2, 38)), /41/);
});

test('Daily trajectory, entry date, streak and interval round trips use a dynamic sector pool', () => {
  const days = validDays(41, Date.UTC(2026, 2, 1));
  const wave = days.map((_, i) => i === 26 ? 110 : i === 30 ? 115 : i === 31 ? 105 : i >= 32 ? 120 : 100);
  const flat = days.map(() => 100);
  const sectorNames = {ti881101: '波动行业', ti881102: '平稳行业'};
  const raw: RawSeries = {
    sh000300: Object.fromEntries(days.map((day): [string, number] => [day, 100])),
    ti881101: Object.fromEntries(days.map((day, i): [string, number] => [day, wave[i]])),
    ti881102: Object.fromEntries(days.map((day, i): [string, number] => [day, flat[i]]))
  };
  const aligned = R.align(raw, days, sectorNames);
  assert.deepEqual(aligned.sectorNames, sectorNames);
  assert.deepEqual(Object.keys(aligned.prices), ['sh000300', 'ti881101', 'ti881102']);

  const snap = R.snapshot(aligned, R.baseCode, 40, 10);
  assert.deepEqual(snap.rows.map(r => [r.code, r.name]), [['ti881101', '波动行业'], ['ti881102', '平稳行业']]);
  assert.deepEqual(snap.current, [2, 0, 0, 0]);
  assert.deepEqual(snap.past, [2, 0, 0, 0]);
  assert.deepEqual(snap.missing, []);

  const waveRow = snap.rows[0], flatRow = snap.rows[1];
  assert.equal(waveRow.roundTrips, 1);
  assert.equal(waveRow.switches, 2);
  assert.equal(waveRow.streak, 9);
  assert.equal(waveRow.entered, days[32]);
  assert.equal(waveRow.prev.q, 0);
  assert.equal(waveRow.q, 0);
  assert.equal(waveRow.moved, false);
  assert.equal(flatRow.roundTrips, 0);
  assert.equal(flatRow.switches, 0);
  assert.equal(flatRow.streak, 21);
  assert.equal(flatRow.entered, days[20]);

  const trail = R.trajectory(aligned, R.baseCode, 'ti881101', 40);
  assert.equal(trail.points.length, 41);
  assert.equal(trail.points[31]?.q, 1);
  assert.equal(trail.points[30]?.q, 0);
  assert.equal(trail.points[32]?.q, 0);
  assert.equal(trail.entered, days[32]);
  assert.equal(trail.streak, 9);
  const upTo32 = R.trajectory(aligned, R.baseCode, 'ti881101', 32);
  assert.equal(upTo32.points.length, 33);
  assert.deepEqual(upTo32.points, trail.points.slice(0, 33));
  assert.equal(upTo32.entered, days[32]);
  assert.equal(upTo32.streak, 1);

  // A missing day inside the run breaks the streak but keeps completed trips.
  const gapped: RawSeries = {...raw, ti881101: {...raw.ti881101}};
  delete gapped.ti881101[days[33]];
  const gappedSnap = R.snapshot(R.align(gapped, days, sectorNames), R.baseCode, 40, 10);
  const gappedRow = gappedSnap.rows.find(r => r.code === 'ti881101');
  assert.ok(gappedRow);
  // Index 33 is also the five-session lookback for index 38.
  assert.equal(gappedRow.streak, 2);
  assert.equal(gappedRow.entered, days[39]);
  assert.equal(gappedRow.roundTrips, 1);
  assert.equal(gappedRow.switches, 2);
  const gappedTrail = R.trajectory(R.align(gapped, days, sectorNames), R.baseCode, 'ti881101', 40);
  assert.equal(gappedTrail.points[33], null);
  assert.equal(gappedTrail.points[38], null);
  assert.equal(gappedTrail.points[39]?.q, 0);
  assert.equal(gappedTrail.points[32]?.q, 0);
  assert.equal(gappedTrail.points[34]?.q, 0);

  // CSV import resolves dynamic codes such as 881101.TI through the pool.
  const csv = ['date,code,close', ...days.flatMap((day, i) => [
    `${day},000300.SH,100`, `${day},881101.TI,${wave[i]}`, `${day},ti881102,${flat[i]}`
  ])].join('\n');
  const parsed = R.fromCSV(csv, days, sectorNames);
  assert.deepEqual(parsed.dates, days);
  assert.deepEqual(parsed.prices, aligned.prices);
  assert.deepEqual(parsed.sectorNames, sectorNames);
  assert.equal(R.snapshot(parsed, R.baseCode, 40, 10).rows[0].name, '波动行业');
});
