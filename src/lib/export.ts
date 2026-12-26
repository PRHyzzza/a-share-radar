import * as Rotation from '../shared/rotation.ts';
import {createDemo} from '../shared/demo.ts';
import {circle, colors, plot, rect, spark, svg, text} from './charts.ts';
import {codeText, money, pct, previousLabel, sourceLabels} from './format.ts';
import type {MarketData, RotationRow, Snapshot, SourceKey, Span} from '../shared/types.ts';

const indexCodes = Rotation.indexCodes;
const BOM = String.fromCharCode(0xfeff);

export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function downloadDetailCsv(snap: Snapshot, rows: RotationRow[], source: SourceKey, base: string) {
  const nameCell = (name: string) => '"' + (/^[=+@-]/.test(name) ? "'" : '') + name.replaceAll('"', '""') + '"';
  // Missing volume values stay blank in the CSV instead of being filled in.
  const num = (value: number | null, digits: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '';
  const csv = ['日期,比较日,数据源,基准,行业,代码,当前象限,比较日象限,相对强度(%),动量(百分点),位移,连续起始日,连续天数,往返次数,切换次数,成交额(元),20日额比,近5日成交额变化(%),量价信号',
    ...rows.map(r => [snap.date, snap.earlier, sourceLabels[source], Rotation.names[base], nameCell(r.name), codeText(r.code),
      Rotation.groups[r.q], Rotation.groups[r.prev.q], r.x.toFixed(4), r.y.toFixed(4), r.distance.toFixed(4),
      r.entered, r.streak, r.roundTrips, r.switches,
      num(r.turnover, 2), num(r.amountRatio, 4), num(r.amountChange, 4), r.volumeSignal ?? ''].join(','))];
  download(new Blob([BOM + csv.join('\r\n')], {type: 'text/csv;charset=utf-8'}),
    '行业明细_' + sourceLabels[source] + '_' + snap.date + '.csv');
}

export function downloadDemoCsv() {
  const sample = createDemo(), rows = ['date,code,close'];
  sample.dates.forEach((date, i) => Rotation.symbols.forEach(c =>
    rows.push([date, codeText(c), sample.prices[c][i].toFixed(8)].join(','))));
  download(new Blob([rows.join('\r\n')], {type: 'text/csv'}), '模拟日线_导入模板.csv');
}

export interface PngOptions {
  data: MarketData;
  snap: Snapshot;
  source: SourceKey;
  base: string;
  t: number;
  span: Span;
  trace: boolean;
  filter: number | null;
  bubbles?: boolean;
}

export async function exportPng({data, snap, source, base, t, span, trace, filter, bubbles}: PngOptions,
  onError: (message: string) => void) {
  const W = 1180, H = 1080;
  let page = rect(0, 0, W, H, '#fff') +
    text(51, 66, '行业轮动象限图', 32, '#172237', 700, 'start') +
    text(1128, 63, '见微   /   ' + sourceLabels[source] + '    ' + snap.date, 17, '#50617b', 500, 'end') +
    text(52, 104, `${snap.rows.length} 个${source === 'industry' ? '行业指数' : '行业 ETF'}    ·    相对${Rotation.names[base]}    ·    ${snap.earlier} 至 ${snap.date}${trace ? '    ·    箭头标注跨象限位移前 6 名' : ''}`, 17, '#62728a', 400, 'start') +
    '<g transform="translate(27 124)">' + plot(snap, 1118, 601, {trace, filter, bubbles}) + '</g>';
  Rotation.groups.forEach((g, i) => {
    const x = 51 + i * 274;
    page += rect(x, 750, 257, 66, colors[i].wash, 11) + circle(x + 24, 783, 6, colors[i].dot) +
      text(x + 41, 790, g, 19, '#1c2c47', 600, 'start') + text(x + 103, 792, snap.current[i], 25, '#1c2c47', 650) +
      text(x + 235, 789, previousLabel[span] + ' ' + snap.past[i], 16, '#62718a', 400, 'end');
  });
  page += text(52, 862, '主要指数    /    虚线为 60 日均线', 18, '#41516a', 550, 'start');
  indexCodes.forEach((code, i) => {
    const x = 51 + i * 274, stats = Rotation.indexStats(data.prices[code], t);
    page += rect(x, 881, 257, 120, '#f6f8fc', 12) + text(x + 15, 912, Rotation.names[code], 17, '#293852', 600, 'start');
    if (!stats) { page += text(x + 15, 945, data.prices[code] ? '当日缺价' : '未导入', 16, '#8996a6', 400, 'start'); return; }
    page += text(x + 15, 945, money(stats.close), 21, '#192944', 650, 'start') +
      text(x + 15, 977, stats.change == null ? '—' : pct(stats.change), 17, stats.change == null ? '#8996a6' : stats.change < 0 ? '#159575' : '#dc493d', 550, 'start') +
      '<g transform="translate(' + (x + 132) + ' 903)">' + spark(stats, 'line' + i, 110, 50) + '</g>' +
      text(x + 242, 977, stats.bias === null ? 'MA60 数据不足' : '偏离 ' + pct(stats.bias, 1), 14, '#69788a', 500, 'end');
  });
  page += text(52, 1047, source === 'demo' ? '示例数据 · 点位近似复原，历史数据模拟' : '数据来源 · ' + sourceLabels[source], 15, '#6b7a92', 400, 'start') +
    text(1128, 1047, '仅供研究，不构成投资建议', 15, '#6b7a92', 400, 'end');
  const svgText = svg(W, H, page), name = '行业轮动_' + sourceLabels[source] + '_' + snap.date + '.png';
  const url = URL.createObjectURL(new Blob([svgText], {type: 'image/svg+xml;charset=utf-8'}));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 2 * W;
    canvas.height = 2 * H;
    canvas.getContext('2d')!.drawImage(img, 0, 0, 2 * W, 2 * H);
    const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw Error();
    download(png, name);
  } catch {
    onError('图片生成失败，请使用新版浏览器重试。');
  } finally {
    URL.revokeObjectURL(url);
  }
}
