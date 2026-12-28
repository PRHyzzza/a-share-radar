import type {SectorRow} from './radar.ts';

export interface ThemeCluster {
  anchor: SectorRow;
  concepts: SectorRow[];
  up: string[];
  broken: string[];
}

const BROAD_TAGS = [
  '融资融券', '沪股通', '深股通', '沪深股通', '陆股通',
  '标普', 'MSCI', '富时罗素', '富时A50',
  '沪深300', '上证50', '中证500', '深成500', '创业板综'
];

export function broadConcept(name: string): boolean {
  const upper = name.trim().toUpperCase();
  return BROAD_TAGS.some(tag => upper.includes(tag.toUpperCase()));
}

function uniq(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

export function overlap(a: readonly string[], b: readonly string[]): {shared: number; union: number; ratio: number | null} {
  const as = new Set(a), bs = new Set(b);
  let shared = 0;
  for (const code of as) if (bs.has(code)) shared++;
  const union = as.size + bs.size - shared;
  return {shared, union, ratio: union ? shared / union : null};
}

function related(a: Set<string>, b: Set<string>): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let shared = 0;
  for (const code of small) if (large.has(code)) shared++;
  return shared >= 2 && shared * 5 >= (a.size + b.size - shared) * 3;
}

function byCode(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function themeClusters(rows: readonly SectorRow[]): {groups: ThemeCluster[]; broad: SectorRow[]} {
  const broad: SectorRow[] = [];
  const items: {row: SectorRow; up: Set<string>}[] = [];
  for (const row of rows) {
    if (row.kind !== 'cn_concept') continue;
    if (broadConcept(row.name)) { broad.push(row); continue; }
    const up = uniq(row.up), broken = uniq(row.broken);
    items.push({row: {...row, up, broken}, up: new Set(up)});
  }
  items.sort((a, b) => b.up.size - a.up.size || byCode(a.row.code, b.row.code));

  const clusters: {row: SectorRow; up: Set<string>}[][] = [];
  for (const item of items) {
    let group = item.up.size >= 2 ? clusters.find(g => g.every(m => related(item.up, m.up))) : undefined;
    if (!group) { group = []; clusters.push(group); }
    group.push(item);
  }

  const groups = clusters.map(group => {
    const up = uniq(group.flatMap(m => m.row.up));
    const upSet = new Set(up);
    const broken = uniq(group.flatMap(m => m.row.broken)).filter(code => !upSet.has(code));
    return {anchor: group[0].row, concepts: group.map(m => m.row), up, broken};
  });
  groups.sort((a, b) => b.up.length - a.up.length || byCode(a.anchor.code, b.anchor.code));
  broad.sort((a,b) => byCode(a.code,b.code));
  return {groups, broad};
}
