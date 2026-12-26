// Approximate coordinates read from the supplied illustration. Neither these
// coordinates nor the interpolated price histories are historical market quotes.
import {baseCode, indices, sectors} from './rotation.ts';
import type {MarketData} from './types.ts';

// x, y, x five sessions earlier, y five sessions earlier
const anchors: Record<string, [number, number, number, number]> = {
  白酒: [14.8, 5.7, 6.25, -8], 食品饮料: [12.9, 2.5, 6.5, -8.2], 旅游: [3.95, .85, -.8, -8.05],
  半导体: [1.05, 8.7, 1.9, 6.4], 医药: [7.6, 1.48, 6.1, -1.9], 家电: [8, 1.2, 7.7, -1.4],
  农业: [4.45, -1.3, 4.7, -1.7], 养殖: [5.2, -2.7, 3.9, -3.65], 电力: [3.05, -3.25, 4.4, -4],
  银行: [6.55, -8.25, 5.85, -6.2], 电池: [-9, -1.1, -10.4, -2.5],
  新能源汽车: [-7.2, -.85, -8.9, -1.7], 券商: [-.5, -1.4, -3.6, -2.8],
  地产: [-2.45, 6, -5.7, -3.9], 军工: [-2.25, 5, -5.2, -1.05], 传媒: [-.95, .8, -3.3, -6.3],
  光伏: [-6.2, 1.65, -7.3, -1.7], 煤炭: [-.55, 1.8, -2.8, -1.1],
  通信: [-15.7, 7.15, -13.9, 3.3], 有色金属: [-6.5, 8.45, -8.7, 4.3], 人工智能: [-2.9, 7.7, -5.5, 5.2]
};
// Last close, day change and MA60 deviation, taken from the screenshot
// for its four index tiles. CSI 300 is just a simulated benchmark series.
const tiles: [number, number, number][] = [[4150, 1.28, -4.3], [3639.59, 1.08, -2.2], [10768.18, 1.59, -8.7],
  [2335.84, 1.51, -14.6], [1366.16, 2.84, -1.1]];

export function createDemo(): MarketData {
  let seed = 7130;
  function noise() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296 - .5;
  }
  const dates: string[] = [], prices: Record<string, number[]> = {}, last = 139;
  const date = new Date('2026-12-08T00:00:00Z');
  while (dates.length <= last) {
    if (![0, 6].includes(date.getUTCDay())) dates.unshift(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() - 1);
  }
  Object.keys(indices).forEach((code, j) => {
    const [close, change, bias] = tiles[j];
    const arr = [close, close / (1 + change / 100)];
    let drift = 0;
    for (let d = 2; d <= last; d++) {
      drift = drift * .84 + noise() * .019;
      arr.push(close * (1 + drift + Math.sin(d * .4 + j) * .006 + noise() * .009));
    }
    const diff = close / (1 + bias / 100) * 60 - arr.slice(0, 60).reduce((a, b) => a + b, 0);
    for (let d = 2; d <= last; d++) arr[d] += diff * Math.min(d - 1, 58) / (58 * 59 / 2);
    prices[code] = arr.reverse();
  });
  const bench = prices[baseCode];
  // Solve for the endpoint ratios so even demo mode runs the same math
  // as imported/synced quotes, including when changing the benchmark.
  Object.entries(sectors).forEach(([code, name], j) => {
    const [x, y, px, py] = anchors[name];
    const r0 = 1 + x / 100;
    const r5 = r0 / (1 + y / 100 * bench[last - 5] / bench[last]);
    const r10 = r5 / (1 + py / 100 * bench[last - 10] / bench[last - 5]);
    const stops: [number, number][] = [[0, r0], [5, r5], [10, r10], [20, 1], [25, r5 / (1 + px / 100)]];
    for (let d = 30; d <= last + 5; d += 5) stops.push([d, 1 + .055 * Math.sin(d * .15 + j) + noise() * .078]);
    prices[code] = dates.map((_, i) => {
      const d = last - i, next = stops.findIndex(([k]) => k >= d);
      const [b, rb] = stops[next], [a, ra] = stops[Math.max(0, next - 1)];
      const ratio = b === d ? rb : ra + (d - a) / (b - a) * (rb - ra) + noise() * .017;
      return bench[i] * ratio / 4000;
    });
  });
  return {dates, prices};
}
