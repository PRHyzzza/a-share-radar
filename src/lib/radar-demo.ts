import {demoPools} from '../shared/limit-pools.ts';
import type {RadarMetric, RadarPayload, SectorKind, SectorRow} from '../shared/radar.ts';

const date = '2026-12-25';
const pools = demoPools(date);
if (pools.up.kind !== 'up' || pools.break.kind !== 'break') throw Error('示例股票池无效。');
const up = pools.up.items, broken = pools.break.items;
function sector(kind: SectorKind, id: number, name: string, u: number[], b: number[], delta: number): SectorRow {
  return {code: 'ti' + id, kind, name, delta, up: u.map(i => up[i].thscode), broken: b.map(i => broken[i].thscode),
    sealRate: u.length / (u.length + b.length), peak: u.length ? Math.max(...u.map(i => up[i].continue_day_cnt)) : null};
}
export const demoRadar: RadarPayload = {
  date, dailyDate: date, previous: '2026-12-24', up, broken, warnings: [], unmatched: {industry: 0, cn_concept: 0},
  rows: [
    sector('industry', 991001, '电子设备', [0, 3, 4], [3], 2),
    sector('industry', 991002, '能源电力', [2], [0], 0),
    sector('industry', 991003, '汽车零部件', [5], [], -1),
    sector('industry', 991004, '生物医药', [1], [], 1),
    sector('industry', 991005, '化学制品', [], [2], -1),
    sector('industry', 991006, '软件开发', [], [1], 0),
    sector('cn_concept', 992001, '人工智能', [0, 3, 4, 5], [1, 3], 2),
    sector('cn_concept', 992002, '算力租赁', [0, 2, 4], [0, 1], 1),
    sector('cn_concept', 992003, '先进封装', [0, 4], [], 0),
    sector('cn_concept', 992004, '新能源汽车', [2, 5], [2], -1),
    sector('cn_concept', 992005, '创新药', [1], [], 1)
  ]
};
export const demoMetrics: Record<string, RadarMetric> = Object.fromEntries(demoRadar.rows.map((row, i) => {
  const excess = [4.32, 1.85, -1.08, 0.64, -2.14, -0.13, 5.78, 3.12, 2.35, -0.82, 1.09][i];
  return [row.code, {code: row.code, date, excess, quadrant: excess > 0 ? '领先' : '转弱', amountChange: excess * 3.7}];
}));
