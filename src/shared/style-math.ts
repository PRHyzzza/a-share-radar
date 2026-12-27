// 市场风格纯计算：区间收益、相对收益差与连续同号天数。仅读取 t 及之前的数据，不跨期补值。
import type {StyleData} from './style-data.ts';

const EPS = 1e-9;
const validPrice = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
// 有效价格为正有限数字；近 0 误差（绝对值 < 1e-9）归零，同时把 -0 规范为 0。
const clean = (value: number): number => (Math.abs(value) < EPS ? 0 : value);

function series(data: StyleData, code: string): readonly (number | null)[] | null {
  const arr = data.prices[code];
  return Array.isArray(arr) ? arr : null;
}

// t 为数据内整数索引，n 为正整数，起点 t-n 不早于 0。
function validArgs(data: StyleData, arr: readonly (number | null)[], t: number, n: number): boolean {
  return Number.isInteger(t) && Number.isInteger(n) && n > 0 && t >= n && t < arr.length && t < data.dates.length;
}

/** t 相对 t-n 的价格收益率（百分数）；只取两个端点，端点缺失/无效或参数非法时为 null。 */
export function gain(data: StyleData, code: string, t: number, n: number): number | null {
  const arr = series(data, code);
  if (!arr || !validArgs(data, arr, t, n)) return null;
  const p0 = arr[t - n], p1 = arr[t];
  if (!validPrice(p0) || !validPrice(p1)) return null;
  const value = (p1 / p0 - 1) * 100;
  return Number.isFinite(value) ? clean(value) : null;
}

/** A 减 B 的 n 日收益差（百分点）；任一收益缺失时为 null。 */
export function spread(data: StyleData, a: string, b: string, t: number, n: number): number | null {
  const ga = gain(data, a, t, n), gb = gain(data, b, t, n);
  if (ga === null || gb === null) return null;
  return clean(ga - gb);
}

// Keep the leader, win totals and streak in agreement at the displayed precision.
export function side(gap: number | null) {
  return gap == null ? null : Math.abs(gap) < 0.005 ? 0 : Math.sign(gap);
}

/** 从 t 倒数的连续占优天数，遇到持平、缺值或反向即停止。 */
export function runLength(data: StyleData, a: string, b: string, t: number, n: number): number | null {
  const current = side(spread(data, a, b, t, n));
  if (!current) return current;
  let count = 1;
  for (let k = t - 1; k >= n; k--) {
    if (side(spread(data, a, b, k, n)) !== current) break;
    count++;
  }
  return count;
}
