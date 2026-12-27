export const styleNames: Record<string, string> = {
  '000015.SH': '上证红利', '000993.SH': '全指信息', '399371.SZ': '国证价值', '399370.SZ': '国证成长',
  '000300.SH': '沪深300', '000852.SH': '中证1000', '000932.SH': '中证主要消费', '000991.SH': '全指医药',
  '000986.SH': '全指能源', '000992.SH': '全指金融地产'
};
export const stylePairs = [
  {name: '红利与科技', left: '红利', right: '科技', a: '000015.SH', b: '000993.SH'},
  {name: '价值与成长', left: '价值', right: '成长', a: '399371.SZ', b: '399370.SZ'},
  {name: '大盘与小盘', left: '大盘', right: '小盘', a: '000300.SH', b: '000852.SH'}
];
export const horizons = [1, 5, 20, 60] as const;
export interface StyleData {
  dates: string[];
  prices: Record<string, (number | null)[]>;
}
