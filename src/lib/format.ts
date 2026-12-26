import type {SourceKey} from '../shared/types.ts';

export const signed = (n: number, d = 2) => (n >= 0 ? '+' : '') + n.toFixed(d);
export const pct = (n: number, d = 2) => signed(n, d) + '%';
export const money = (n: number) =>
  n.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
export const codeText = (c: string) => c.slice(2) + '.' + c.slice(0, 2).toUpperCase();
export const cls = (n: number) => n >= 0 ? 'up' : 'down';
export const previousLabel: Record<number, string> = {5: '一周前', 10: '两周前', 20: '一月前'};
export const sourceLabels: Record<SourceKey, string> = {
  demo: '示例数据', csv: '本地 CSV', fuyao: '同花顺日线', tencent: '腾讯日线', industry: '同花顺行业指数'
};
