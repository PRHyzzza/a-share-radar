import assert from 'node:assert/strict';
import test from 'node:test';
import {loadStyles} from '../../server/styles.ts';
import {styleNames} from '../../src/shared/style-data.ts';
import {gain, spread, runLength} from '../../src/shared/style-math.ts';
import type {GetJson} from '../../server/providers.ts';

const dates = ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'];
const now = Date.parse('2026-12-28T10:00:00+08:00');
const point = (i: number, close_price: number) => ({date_ms: Date.parse(dates[i] + 'T00:00:00+08:00'), close_price});
const code = '000015.SH';
const group = {thscode: code, item: [point(3, 105), point(1, 101), point(0, 100)]};
const makeGet = (item: unknown[], log: URL[] = []): GetJson => async raw => {
  const url = new URL(raw);
  log.push(url);
  return {code: 0, data: {item: url.pathname.endsWith('trading-days') ? dates.map(date => ({date})) : item}};
};

test('uses one batch of ten indices, calendar gaps and missing groups stay empty before close', async () => {
  const log: URL[] = [];
  const data = await loadStyles('k', makeGet([group], log), now);
  assert.equal(log.length, 2);
  assert.equal(log[0].searchParams.get('end_date'), '20261227');
  assert.deepEqual(log[1].searchParams.get('thscodes')?.split(','), Object.keys(styleNames));
  assert.equal(Object.keys(styleNames).length, 10);
  assert.deepEqual(data.prices[code], [100, 101, null, 105]);
  assert.deepEqual(data.prices['000993.SH'], [null, null, null, null]);
  assert.equal(gain(data, code, 3, 1), null);
  assert.equal(spread(data, code, '000993.SH', 3, 3), null);
});

test('rejects duplicate groups, duplicate days and bars from the unfinished session', async () => {
  await assert.rejects(loadStyles('k', makeGet([group, group]), now), /分组异常/);
  await assert.rejects(loadStyles('k', makeGet([{...group, item: [point(1, 10), point(1, 11)]}]), now), /重复/);
  await assert.rejects(loadStyles('k', makeGet([{...group, item: [{date_ms: now, close_price: 20}]}]), now), /超出/);
  await assert.rejects(loadStyles('k', makeGet([]), now), /未获取/);
});

test('a displayed tie interrupts a run and future price changes cannot affect past spreads', () => {
  const data = {dates, prices: {a: [100, 100.001, 105, 106], b: [100, 100, 100, 100]}};
  assert.equal(runLength(data, 'a', 'b', 1, 1), 0);
  assert.equal(runLength(data, 'a', 'b', 2, 1), 1);
  const old = spread(data, 'a', 'b', 2, 2);
  data.prices.b[3] = 9999;
  assert.equal(spread(data, 'a', 'b', 2, 2), old);
});
