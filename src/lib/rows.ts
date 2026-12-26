import {codeText} from './format.ts';
import type {RotationRow, Snapshot, SortKey} from '../shared/types.ts';

export interface RowQuery {
  filter: number | null;
  movedOnly: boolean;
  query: string;
  sort: SortKey;
  descending: boolean;
}

export function visibleRows(snap: Snapshot, q: RowQuery): RotationRow[] {
  const query = q.query.trim().toLowerCase();
  const compare = (a: RotationRow, b: RotationRow): number => {
    if (q.sort === 'name') return a.name.localeCompare(b.name, 'zh');
    const va = q.sort === 'prev' ? a.prev.q : a[q.sort] as number;
    const vb = q.sort === 'prev' ? b.prev.q : b[q.sort] as number;
    return va - vb;
  };
  return snap.rows.filter(r =>
    (!q.movedOnly || r.moved) && (q.filter === null || q.filter === r.q) &&
    (r.name.includes(query) || r.code.includes(query) || codeText(r.code).toLowerCase().includes(query)))
    .sort((a, b) => (q.descending ? -1 : 1) * compare(a, b));
}
