import test from 'node:test';
import assert from 'node:assert/strict';
import {breadth, temperatureScore, turnoverCoverage} from '../../src/shared/sentiment-stats.ts';
import {promotionModes, scoreParts, trendModes, trendValue} from '../../src/lib/sentiment.ts';
import type {TrendDay} from '../../src/lib/sentiment.ts';
import type {BoardStats, MarketSnapshot, SnapshotRow} from '../../src/shared/types.ts';

const day = '2026-12-08';
const at = Date.parse(day + 'T15:30:00+08:00');
const board: BoardStats = {
  date: day, timestamp: at, sealed: 6, opened: 4, touched: 10, sealRate: .6, highest: 7,
  levels: [
    {level: 1, count: 3, rate: null}, {level: 2, count: 2, rate: .2}, {level: 3, count: 1, rate: .5},
    {level: 4, count: 1, rate: .8}, {level: 5, count: 1, rate: .4}
  ]
};
const market: MarketSnapshot = {
  date: day, timestamp: at, up: 2, down: 1, flat: 1, total: 4, universe: 4,
  median: .5, turnover: 492, bins: [0, 0, 0, 0, 4, 0, 0, 0, 0]
};

test('Turnover coverage counts traded unique stocks including missing price change', () => {
  const rows: SnapshotRow[] = [
    {thscode: '600001.SH', volume: 10, price_change_ratio_pct: 1.2, turnover: 100},
    {thscode: '600002.SH', volume: 20, price_change_ratio_pct: null, turnover: 50},
    {thscode: '600003.SH', volume: 30, price_change_ratio_pct: 3, turnover: null},
    {thscode: '600004.SH', volume: 0, price_change_ratio_pct: 1, turnover: 80},
    {thscode: '600005.SH', volume: 5, price_change_ratio_pct: null, turnover: -1},
    {thscode: '600006.SH', volume: 7, price_change_ratio_pct: -2},
    {thscode: '600007.SH', volume: 8, price_change_ratio_pct: null, turnover: 0},
    {thscode: '600001.SH', volume: 10, price_change_ratio_pct: 1.2, turnover: 100},
    {thscode: '', volume: 9, turnover: 10}
  ];
  assert.deepEqual(turnoverCoverage(rows), {valid: 3, total: 6});
  const out = breadth(rows);
  assert.equal(out.total, 3); // 600001, 600003 and 600006 have both a trade and a change.
  assert.deepEqual([out.up, out.down, out.flat], [2, 1, 0]);
  assert.equal(out.turnover, null);
  assert.deepEqual(Object.keys(out).sort(), ['bins', 'down', 'flat', 'median', 'total', 'turnover', 'up']);
});

test('Temperature contributions add up only when the score is available', () => {
  assert.equal(temperatureScore(board, market), 54);
  assert.deepEqual(scoreParts({board, market}), {up: 30, seal: 24});
  assert.equal(scoreParts({board, market: {...market, date: '2026-12-07'}}), null);
});

test('Trend modes cover only interface tiers and unknown values stay null', () => {
  assert.deepEqual(trendModes.map(row => row.label), ['最高板', '二板档', '三板档', '四板档', '五板以上', '历史温度']);
  assert.deepEqual(promotionModes.map(row => row.tier), [1, 2, 3, 4]);
  assert.ok(!trendModes.some(row => String(row.mode) === 'five-six' || row.label.includes('五进六')));

  const row: TrendDay = {
    date: day, sealed: 6, opened: 4, sealRate: .6, highest: 7,
    levels: [
      {level: 1, count: 3, rate: .99}, {level: 2, count: 2, rate: .2}, {level: 3, count: 1, rate: .5},
      {level: 4, count: 1, rate: .8}, {level: 5, count: 1, rate: .4}
    ]
  };
  assert.equal(trendValue(row, 'highest'), 7);
  assert.equal(trendValue(row, 'two'), .2);
  assert.equal(trendValue(row, 'three'), .5);
  assert.equal(trendValue(row, 'four'), .8);
  assert.equal(trendValue(row, 'five-plus'), .4);
  assert.equal(trendValue(row, 'temperature', {[day]: 55}), 55);
  assert.equal(trendValue(row, 'temperature', {}), null);
  assert.equal(trendValue(row, 'temperature', {[day]: NaN}), null);
  assert.equal(trendValue({...row, highest: null}, 'highest'), null);
  assert.equal(trendValue({...row, levels: undefined}, 'two'), null);
  assert.equal(trendValue(undefined, 'highest'), null);
});
