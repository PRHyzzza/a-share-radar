import test from 'node:test';
import assert from 'node:assert/strict';
import {gain, spread, runLength} from '../../src/shared/style-math.ts';
import type {StyleData} from '../../src/shared/style-data.ts';

const flat = [100, 100, 100, 100, 100, 100, 100];
// 日涨幅依次为 +10%, +10%, +10%, 0, +10%, +10%
const rising = [100, 110, 121, 133.1, 133.1, 146.41, 161.051];

function make(prices: Record<string, (number | null)[]>): StyleData {
  const len = Math.max(...Object.values(prices).map(s => s.length));
  return {dates: Array.from({length: len}, (_, i) => `d${i}`), prices};
}

function close(actual: number | null, expected: number): void {
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-9, `期望 ${expected}，实际 ${actual}`);
}

test('gain：t 相对 t-n 的百分比收益率，只取有效端点', () => {
  const data = make({A: [100, 110, null, 121]});
  close(gain(data, 'A', 1, 1), 10);
  close(gain(data, 'A', 3, 2), 10);
  close(gain(data, 'A', 3, 3), 21); // 区间中间缺口被忽略
  assert.equal(gain(data, 'A', 3, 1), null); // 端点为 null
  assert.equal(gain(data, 'A', 2, 1), null);
  assert.equal(gain(data, 'A', 0, 1), null); // 起点越界
});

test('gain：无效价格与非法参数返回 null，同价与近 0 误差归零', () => {
  const data = make({A: [100, 0, -5, NaN, Infinity, 100], B: [100, 100],
    tiny: [100, 100 + 1e-10], move: [100, 50, 100]});
  for (const t of [1, 2, 3, 4, 5]) assert.equal(gain(data, 'A', t, 1), null); // 0、负数、NaN、Infinity
  assert.equal(gain(data, 'A', 2, 2), null); // 终点为负
  assert.equal(gain(data, 'A', 6, 1), null); // t 超出数据
  assert.equal(gain(data, 'B', 2, 1), null); // t 超出该序列
  assert.equal(gain(data, 'Z', 1, 1), null);
  assert.equal(gain(data, 'toString', 1, 1), null);
  for (const n of [0, -1, 1.5, NaN]) assert.equal(gain(data, 'A', 2, n), null);
  assert.equal(gain(data, 'A', 1.5, 1), null);
  assert.equal(gain(data, 'B', 1, 1), 0); // 同价
  assert.equal(gain(data, 'tiny', 1, 1), 0); // 近 0 误差归零
  close(gain(data, 'move', 1, 1), -50);
  close(gain(data, 'move', 2, 1), 100);
});

test('spread：A 减 B 的百分点收益差', () => {
  const data = make({A: [100, 110, 121], B: [100, 120, 120], C: [100, 100, 100]});
  close(spread(data, 'A', 'B', 1, 1), -10);
  close(spread(data, 'A', 'B', 2, 1), 10);
  close(spread(data, 'A', 'B', 2, 2), 1);
  close(spread(data, 'B', 'A', 1, 1), 10);
  assert.equal(spread(data, 'A', 'A', 2, 2), 0);
  assert.equal(spread(data, 'A', 'C', 2, 3), null);
  assert.equal(spread(data, 'A', 'B', 2, 0), null);
  assert.equal(spread(data, 'A', 'Z', 2, 1), null);
  const tiny = make({A: [100, 200], B: [100, 200 + 1e-10]});
  assert.equal(spread(tiny, 'A', 'B', 1, 1), 0); // 近 0 误差归零
});

test('runLength：从 t 倒数连续同号天数，遇 0、缺值或变号即止', () => {
  const data = make({rising, flat});
  assert.equal(runLength(data, 'rising', 'flat', 6, 1), 2); // t-2 日收益差为 0 而止
  assert.equal(runLength(data, 'rising', 'flat', 5, 1), 1);
  assert.equal(runLength(data, 'rising', 'flat', 4, 1), 0); // 当日收益差为 0
  assert.equal(runLength(data, 'rising', 'flat', 3, 1), 3); // 数到数据起点为止
  assert.equal(runLength(data, 'rising', 'flat', 2, 1), 2); // 不读取 t 之后的数据
});

test('runLength：历史变号或缺值即止，当前缺值返回 null', () => {
  const data = make({W: [100, 121, 121, 121], V: [100, 110, 121, 133.1],
    P: [100, 110, 121, null, 121, 133.1], Q: flat.slice(0, 6)});
  assert.equal(runLength(data, 'W', 'V', 3, 1), 2); // t-2 日由正转负
  assert.equal(runLength(data, 'W', 'V', 1, 1), 1);
  assert.equal(runLength(data, 'P', 'Q', 5, 1), 1); // t-1 日缺值，不跨期补值
  assert.equal(runLength(data, 'P', 'Q', 4, 1), null);
  assert.equal(runLength(data, 'P', 'Q', 3, 1), null);
  assert.equal(runLength(data, 'Z', 'Q', 5, 1), null);
});

test('runLength：最早只能数到 k = n，参数非法或越界返回 null', () => {
  const data = make({A: [100, 110, 121, 133.1, 146.41], B: [100, 100, 100, 100, 100]});
  assert.equal(runLength(data, 'A', 'B', 4, 2), 3);
  assert.equal(runLength(data, 'A', 'B', 1, 2), null);
  assert.equal(runLength(data, 'A', 'B', 5, 2), null);
  for (const n of [0, -1, 1.5]) assert.equal(runLength(data, 'A', 'B', 4, n), null);
  assert.equal(runLength(data, 'A', 'B', 2.5, 1), null);
});
