// SVG string builders. Output is rendered with dangerouslySetInnerHTML and is
// may include dynamic display names from the industry catalog.
import {groups, indices} from '../shared/rotation.ts';
import type {IndexStats, RotationRow, Snapshot} from '../shared/types.ts';

export interface ChartColors {
  dot: string;
  strong: string;
  wash: string;
  area: string;
}

export const colors: ChartColors[] = [
  {dot: '#ea5045', strong: '#d83e36', wash: '#fff0ed', area: '#fff5f3'},
  {dot: '#ec9e22', strong: '#c47c0d', wash: '#fff6e4', area: '#fffaef'},
  {dot: '#18a478', strong: '#0b8a63', wash: '#e7f8f1', area: '#f0faf6'},
  {dot: '#4082ee', strong: '#286ad8', wash: '#edf4ff', area: '#f0f6ff'}
];

const fonts = 'Segoe UI, Microsoft YaHei UI, PingFang SC, sans-serif';
const escapeXml = (s: string | number) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

export const text = (x: number, y: number, s: string | number, size = 12, color = '#8390a3',
  weight = 400, anchor = 'middle', attrs = '') =>
  '<text x="' + x + '" y="' + y + '" font-size="' + size + '" text-anchor="' + anchor +
  '" font-weight="' + weight + '" fill="' + color + '" ' + attrs + '>' + escapeXml(s) + '</text>';

export const line = (x1: number, y1: number, x2: number, y2: number, c: string, w = 1, attrs = '') =>
  '<line x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '" stroke="' + c +
  '" stroke-width="' + w + '" ' + attrs + '/>';

export const circle = (x: number, y: number, r: number, c: string, attrs = '') =>
  '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + c + '" ' + attrs + '/>';

export const rect = (x: number, y: number, w: number, h: number, c: string, r = 0) =>
  '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + r + '" fill="' + c + '"/>';

export function svg(w: number, h: number, inner: string, extra = '') {
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h + '" width="' + w +
    '" height="' + h + '" font-family="' + fonts + '" ' + extra + '>' + inner + '</svg>';
}

interface Scale {extent: number; ticks: number[]}

function scale(max: number, count: number): Scale {
  const raw = Math.max(.01, max * .99 / count), pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].find(x => x * pow >= raw)! * pow;
  const extent = Math.max(max * 1.15, step * count * 1.08);
  const ticks = [];
  for (let i = -count; i <= count; i++) ticks.push(Number((i * step).toFixed(4)));
  return {extent, ticks};
}

interface XY {x: number; y: number}
interface Measured extends XY {r: number; prominent: boolean; item: RotationRow; prev: XY}
type Box = [number, number, number, number];

function arrow(a: XY, b: XY, color: string, endRadius: number, small: boolean) {
  const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), ux = dx / d, uy = dy / d;
  const r = small ? 3.2 : 4.1;
  if (d < endRadius + r + 3) return '';
  const x = b.x - ux * (endRadius + 2), y = b.y - uy * (endRadius + 2);
  const len = Math.min(small ? 8 : 10, d - endRadius - r - 2);
  const tip = [[x, y], [x - ux * len - uy * len * .43, y - uy * len + ux * len * .43], [x - ux * len + uy * len * .43, y - uy * len - ux * len * .43]];
  return line(a.x, a.y, x - ux * len * .75, y - uy * len * .75, color, small ? 1.65 : 2.15, 'stroke-linecap="round"') +
    '<polygon points="' + tip.map(p => p.join(',')).join(' ') + '" fill="' + color + '" stroke="' + color + '" stroke-linejoin="round"/>' +
    circle(a.x, a.y, r, 'white', 'stroke="' + color + '" stroke-width="2"');
}

// Minimize label collisions with points, corner titles, tails and other labels.
function place(p: {x: number; y: number; r: number}, width: number, height: number,
  limits: Box, boxes: Box[], paths: [XY, XY][], preferred?: number) {
  const {x, y, r} = p;
  const [l, t, right, bottom] = limits;
  let best: {x: number; y: number; box: Box; jump: number} | undefined, score = Infinity;
  const dirs: [number, number][] = [[0, -1], [1, 0], [-1, 0], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
  if (preferred !== undefined) dirs.unshift(dirs[preferred]);
  for (const jump of [0, 9, 18, 28, 40, 55, 75]) {
    for (const [idx, [u, v]] of dirs.entries()) {
      const xx = Math.min(right - width / 2, Math.max(l + width / 2, x + u * (width / 2 + r + 4 + jump)));
      const yy = Math.min(bottom - height / 2, Math.max(t + height / 2, y + v * (height / 2 + r + 3 + jump)));
      const box: Box = [xx - width / 2, yy - height / 2, xx + width / 2, yy + height / 2];
      let cost = idx * .9 + jump * 1.2;
      const cx = (l + right) / 2, cy = (t + bottom) / 2;
      if (box[0] < cx && box[2] > cx) cost += 4;
      if (box[1] < cy && box[3] > cy) cost += 6;
      for (const b of boxes) {
        const dx = Math.min(box[2], b[2]) - Math.max(box[0], b[0]);
        const dy = Math.min(box[3], b[3]) - Math.max(box[1], b[1]);
        if (dx > 0 && dy > 0) cost += 180 + dx * dy;
      }
      for (const [a, b] of paths) {
        for (let k = 0; k <= 20; k++) {
          const px = a.x + (b.x - a.x) * k / 20, py = a.y + (b.y - a.y) * k / 20;
          if (px > box[0] && px < box[2] && py > box[1] && py < box[3]) { cost += 14; break; }
        }
      }
      if (cost < score) { best = {x: xx, y: yy, box, jump}; score = cost; }
    }
    if (score < 11) break;
  }
  boxes.push(best!.box);
  return best!;
}

export interface PlotOptions {
  trace?: boolean;
  bubbles?: boolean;
  filter?: number | null;
}

export function plot(snap: Snapshot, w: number, h: number, {trace = true, filter = null, bubbles = false}: PlotOptions = {}) {
  const small = w < 600, slim = w < 420;
  const left = slim ? 40 : small ? 53 : 64, right = w - (small ? 8 : 15), top = 7, bottom = h - (small ? 43 : 52);
  const cx = (left + right) / 2, cy = (top + bottom) / 2, rw = right - cx, rh = bottom - cy;
  const shown = trace ? snap.movers.slice(0, 6) : [];
  const measured = [...snap.rows, ...shown.map(p => p.prev)];
  const sx = scale(Math.max(1, ...measured.map(p => Math.abs(p.x))), slim ? 2 : 3);
  const sy = scale(Math.max(1, ...measured.map(p => Math.abs(p.y))), 4);
  const toScreen = (p: XY): XY => ({x: cx + rw * p.x / sx.extent, y: cy - rh * p.y / sy.extent});
  const maxAmount = bubbles ? Math.max(1, ...snap.rows.map(row => row.turnover ?? 0)) : 1;
  const positions: Measured[] = snap.rows.map(item => {
    const prominent = shown.includes(item);
    // Keep small symbols clickable. Within the current pool area grows with turnover.
    const r = bubbles ? Math.sqrt(18 + (small ? 135 : 265) * (item.turnover ?? 0) / maxAmount)
      : prominent ? (small ? 5.7 : 7.4) : (small ? 4.1 : 5);
    return {...toScreen(item), r, item, prominent, prev: toScreen(item.prev)};
  });
  let base = '', grid = '', captions = '', paths = '', dots = '', labels = '';
  const boxes: Box[] = [], segments: [XY, XY][] = [];
  const order = [[cx, top], [cx, cy], [left, cy], [left, top]];
  for (const [q, [x, y]] of order.entries()) {
    base += rect(x, y, rw, rh, colors[q].area);
    const isLeft = q > 1, isTop = q === 0 || q === 3;
    const tx = isLeft ? left + (small ? 8 : 17) : right - (small ? 8 : 17), ty = isTop ? top + (small ? 22 : 29) : bottom - (small ? 12 : 15);
    const size = small ? 14 : 18;
    captions += text(tx, ty, groups[q], size, colors[q].strong, 650, isLeft ? 'start' : 'end', 'opacity=".78"');
    boxes.push([isLeft ? tx : tx - size * 2 - 4, ty - size - 2, isLeft ? tx + size * 2 + 4 : tx, ty + 5]);
  }
  const tickStyle = 'stroke-dasharray="3 4"';
  for (const v of sx.ticks) {
    const x = cx + rw * v / sx.extent;
    if (v) grid += line(x, top, x, bottom, '#dbe1e9', .9, tickStyle);
    captions += text(x, bottom + 17, v, small ? 10 : 11.5, '#738097');
  }
  for (const v of sy.ticks) {
    const y = cy - rh * v / sy.extent;
    if (v) grid += line(left, y, right, y, '#dbe1e9', .9, tickStyle);
    captions += text(left - (small ? 5 : 10), y + 4, v, small ? 10 : 11.5, '#738097', 400, 'end');
  }
  grid += line(left, cy, right, cy, '#99a7ba', 1.1) + line(cx, top, cx, bottom, '#99a7ba', 1.1);
  captions += text(cx, h - 6, '20日相对强度（%）', small ? 11 : 13, '#627087', 500);
  const axisX = slim ? 10 : small ? 13 : 18;
  captions += text(axisX, cy, '5日超额（百分点）', small ? 11 : 13, '#627087', 500, 'middle', 'transform="rotate(-90 ' + axisX + ' ' + cy + ')"');
  for (const p of positions) {
    const {x, y, r, prominent, prev, item} = p;
    const color = colors[item.q].dot;
    const dim = filter !== null && filter !== item.q;
    boxes.push([x - r - 1, y - r - 1, x + r + 1, y + r + 1]);
    if (prominent) {
      paths += '<g class="trajectory" data-code="' + escapeXml(item.code) + '" opacity="' + (dim ? .09 : .96) + '">' + arrow(prev, p, color, r, small) + '</g>';
      boxes.push([prev.x - 4, prev.y - 4, prev.x + 4, prev.y + 4]);
      segments.push([prev, p]);
    }
  }
  const hints: Record<string, number> = {白酒: 0, 食品饮料: 0, 地产: 2, 军工: 1, 传媒: 2, 旅游: 0, 煤炭: 2, 医药: 0, 家电: 1, 银行: 1, 券商: 2, 电池: 2, 新能源汽车: 3, 人工智能: 0, 通信: 0};
  // Serve the crowded points first, giving movers priority.
  const crowd = (p: XY) => positions.reduce((sum, b) => sum + (Math.hypot(p.x - b.x, p.y - b.y) < 60 ? 1 : 0), 0);
  const density = new Map(positions.map(p => [p, crowd(p)]));
  positions.sort((a, b) => Number(b.prominent) - Number(a.prominent) || density.get(b)! - density.get(a)!);
  let labelsLeft = small ? 21 : Math.max(24, Math.floor(w * h / 11500));
  for (const p of positions) {
    const {item, x, y, r, prominent} = p, color = colors[item.q].dot;
    const size = slim ? (prominent ? 12 : 10.5) : small ? (prominent ? 13 : 11.5) : prominent ? 15 : 13.5;
    const width = size * item.name.length + 5;
    const dim = filter !== null && item.q !== filter;
    const attrs = ' data-code="' + escapeXml(item.code) + '" opacity="' + (dim ? .12 : 1) + '"';
    const opacity = !bubbles ? 1 : item.amountRatio == null ? .28 : .32 + .34 * Math.min(item.amountRatio, 2);
    const fill = bubbles && item.turnover == null ? '#8996a9' : color;
    dots += '<g class="sector" role="button" tabindex="0" aria-label="' + escapeXml(item.name) + '，' + groups[item.q] + '"' + attrs + '>' +
      circle(x, y, Math.max(r + 5, 10), color, 'class="ring" opacity="0" pointer-events="none"') +
      circle(x, y, r, fill, 'fill-opacity="' + opacity + '" stroke="white" stroke-width="' + (prominent ? 1.9 : 1.45) + '"') +
      '</g>';
    if (positions.length > 24 && dim && !prominent) continue;
    if (labelsLeft-- <= 0) continue;
    const pos = place(p, width, size + 3, [left + 2, top + 3, right - 2, bottom - 4], boxes, segments,
      Object.hasOwn(hints, item.name) ? hints[item.name] : undefined);
    const ax = Math.max(pos.box[0], Math.min(x, pos.box[2])), ay = Math.max(pos.box[1], Math.min(y, pos.box[3]));
    const d = Math.hypot(ax - x, ay - y);
    labels += '<g class="sector"' + attrs + '>' +
      (d > r + 9 ? line(x + (ax - x) * (r + 2) / d, y + (ay - y) * (r + 2) / d, ax, ay, '#9ba9ba', .85) : '') +
      text(pos.x, pos.y + size * .34, item.name, size, prominent ? '#182436' : '#394960', prominent ? 650 : 450,
        'middle', 'paint-order="stroke" stroke="' + colors[item.q].area + '" stroke-width="2.2" stroke-linejoin="round"') + '</g>';
  }
  const clip = '<defs><clipPath id="mapFrame">' + rect(left, top, right - left, bottom - top, 'white', 9) + '</clipPath></defs>';
  return svg(w, h, clip + '<g clip-path="url(#mapFrame)">' + base + grid + '</g>' + captions + paths + dots + labels,
    'role="group" aria-label="以' + indices[snap.base] + '为基准的行业轮动象限图"');
}

export function spark(stats: IndexStats, id: string, w = 150, h = 56) {
  const {trend, average} = stats;
  const values = [...trend, ...average].filter((n): n is number => n !== null);
  const lo = Math.min(...values), hi = Math.max(...values);
  const sign = stats.bias ?? stats.change;
  const color = sign == null ? '#8696ab' : sign >= 0 ? '#e65349' : '#169b79';
  const x = (i: number) => 2 + (w - 7) * i / (trend.length - 1), y = (v: number) => hi === lo ? h / 2 : h - 5 - (h - 11) * (v - lo) / (hi - lo);
  const path = (arr: (number | null)[]) => arr.map((v, i) => v === null ? '' : (i === 0 || arr[i - 1] === null ? 'M' : 'L') + x(i).toFixed(2) + ' ' + y(v).toFixed(2)).join('');
  const area = trend.includes(null) ? '' : path(trend) + ' L' + (w - 5) + ' ' + h + ' L2 ' + h + 'Z';
  const gradient = '<defs><linearGradient id="' + id + '" x1="0" x2="0" y1="0" y2="1"><stop stop-color="' + color + '" stop-opacity=".14"/><stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>';
  return svg(w, h, gradient + '<path d="' + area + '" fill="url(#' + id + ')"/><path d="' + path(average) + '" stroke="#a2aebd" stroke-width="1.25" stroke-dasharray="4 3" fill="none"/>' +
    '<path d="' + path(trend) + '" stroke="' + color + '" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" fill="none"/>' +
    circle(w - 5, y(trend.at(-1)!), 3.3, color, 'stroke="#fff" stroke-width="1"'), 'preserveAspectRatio="none"');
}
