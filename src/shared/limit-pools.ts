// Shared contract for the limit-up / limit-break / limit-down stock pools.
// Used by both the Node.js server and the browser component.
export type PoolKind = 'up' | 'break' | 'down';

export const poolKinds: readonly PoolKind[] = ['up', 'break', 'down'];

export const poolLabels: Record<PoolKind, string> = {up: '涨停', break: '炸板', down: '跌停'};

export function isPoolKind(value: unknown): value is PoolKind {
  return value === 'up' || value === 'break' || value === 'down';
}

/** Fields shared by every row of the three official pool endpoints. */
export interface PoolStock {
  thscode: string;
  name: string;
  last_price: number;
  price_change_ratio_pct: number;
}

export interface LimitUpStock extends PoolStock {
  limit_up_time: string;
  limit_up_reason: string | null;
  continue_day_text: string;
  continue_day_cnt: number;
  seal_money: number;
  open_times: number | null;
}

export interface LimitBreakStock extends PoolStock {
  open_times: number | null;
  turnover: number;
}

export interface LimitDownStock extends PoolStock {
  first_limit_time: string;
  last_limit_time: string;
}

export interface LimitPoolBase<K extends PoolKind, T> {
  date: string;
  kind: K;
  /** Ready time reported by the upstream endpoint (Unix ms). */
  timestamp: number;
  earliestTimestamp?: number;
  total: number;
  items: T[];
}

export type LimitPoolPayload =
  | LimitPoolBase<'up', LimitUpStock>
  | LimitPoolBase<'break', LimitBreakStock>
  | LimitPoolBase<'down', LimitDownStock>;

export type PoolStockOf<K extends PoolKind> =
  K extends 'up' ? LimitUpStock : K extends 'break' ? LimitBreakStock : LimitDownStock;

// Purely illustrative sample rows. They are not real quotes or recommendations.
const sampleUp: LimitUpStock[] = [
  {thscode: '600001.SH', name: '示例科技', last_price: 24.86, price_change_ratio_pct: 10,
    limit_up_time: '09:31', limit_up_reason: '人工智能 · 算力租赁', continue_day_text: '3天2板', continue_day_cnt: 2,
    seal_money: 386000000, open_times: 1},
  {thscode: '000002.SZ', name: '演示医药', last_price: 15.4, price_change_ratio_pct: 10,
    limit_up_time: '09:42', limit_up_reason: '创新药临床进展', continue_day_text: '首板', continue_day_cnt: 1,
    seal_money: 152000000, open_times: 0},
  {thscode: '600003.SH', name: '样张能源', last_price: 9.87, price_change_ratio_pct: 9.97,
    limit_up_time: '10:05', limit_up_reason: null, continue_day_text: '2连板', continue_day_cnt: 2,
    seal_money: 98000000, open_times: null},
  {thscode: '300004.SZ', name: '模拟电子', last_price: 41.2, price_change_ratio_pct: 19.98,
    limit_up_time: '10:18', limit_up_reason: '消费电子 · 折叠屏', continue_day_text: '首板', continue_day_cnt: 1,
    seal_money: 512000000, open_times: 2},
  {thscode: '688005.SH', name: '样例材料', last_price: 88.66, price_change_ratio_pct: 20,
    limit_up_time: '13:07', limit_up_reason: '半导体材料', continue_day_text: '4天3板', continue_day_cnt: 3,
    seal_money: 274000000, open_times: 3},
  {thscode: '002006.SZ', name: '沙盘汽车', last_price: 18.35, price_change_ratio_pct: 10.01,
    limit_up_time: '14:36', limit_up_reason: '新能源汽车产业链', continue_day_text: '首板', continue_day_cnt: 1,
    seal_money: 63000000, open_times: 1}
];

const sampleBreak: LimitBreakStock[] = [
  {thscode: '600011.SH', name: '虚拟电力', last_price: 7.62, price_change_ratio_pct: 6.12, open_times: 2, turnover: 1250000000},
  {thscode: '300012.SZ', name: '示例软件', last_price: 52.3, price_change_ratio_pct: 12.45, open_times: 1, turnover: 2130000000},
  {thscode: '002013.SZ', name: '演示化工', last_price: 11.02, price_change_ratio_pct: 8.76, open_times: 4, turnover: 684000000},
  {thscode: '600014.SH', name: '样张通信', last_price: 19.88, price_change_ratio_pct: 7.05, open_times: 1, turnover: 921000000}
];

const sampleDown: LimitDownStock[] = [
  {thscode: '000021.SZ', name: '模拟地产', last_price: 3.42, price_change_ratio_pct: -10, first_limit_time: '09:36', last_limit_time: '09:36'},
  {thscode: '600022.SH', name: '样例商贸', last_price: 6.18, price_change_ratio_pct: -9.96, first_limit_time: '10:12', last_limit_time: '14:47'},
  {thscode: '600023.SH', name: '沙盘钢铁', last_price: 4.05, price_change_ratio_pct: -10.03, first_limit_time: '13:25', last_limit_time: '14:52'}
];

/** Local demo payloads for every tab. Never fetched from the network. */
export function demoPools(date: string): Record<PoolKind, LimitPoolPayload> {
  const parsed = Date.parse(date + 'T15:00:00+08:00');
  const timestamp = Number.isFinite(parsed) ? parsed : 0;
  const up = sampleUp.map(row => ({...row}));
  const brk = sampleBreak.map(row => ({...row}));
  const down = sampleDown.map(row => ({...row}));
  return {
    up: {date, kind: 'up', timestamp, total: up.length, items: up},
    break: {date, kind: 'break', timestamp, total: brk.length, items: brk},
    down: {date, kind: 'down', timestamp, total: down.length, items: down}
  };
}
