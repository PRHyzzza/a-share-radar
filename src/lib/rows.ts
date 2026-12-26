import {codeText} from './format.ts';
import type {RotationRow, Snapshot, SortKey} from '../shared/types.ts';

export interface RowQuery {
  filter: number | null;
  movedOnly: boolean;
  query: string;
  sort: SortKey;
  descending: boolean;
}

// Numeric sort value for each key; null marks a missing value.
function sortValue(row: RotationRow, key: SortKey): number | null {
  switch (key) {
    case 'prev': return row.prev.q;
    case 'q': return row.q;
    case 'x': return row.x;
    case 'y': return row.y;
    case 'distance': return row.distance;
    case 'turnover':
      return typeof row.turnover === 'number' && Number.isFinite(row.turnover) ? row.turnover : null;
    case 'amountRatio':
      return typeof row.amountRatio === 'number' && Number.isFinite(row.amountRatio) ? row.amountRatio : null;
    default: return null;
  }
}

export function visibleRows(snap: Snapshot, q: RowQuery): RotationRow[] {
  const query = q.query.trim().toLowerCase();
  const direction = q.descending ? -1 : 1;
  const compare = (a: RotationRow, b: RotationRow): number => {
    if (q.sort === 'name') return direction * a.name.localeCompare(b.name, 'zh');
    const va = sortValue(a, q.sort), vb = sortValue(b, q.sort);
    // Missing values always sort last, whichever direction is active.
    if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
    return direction * (va - vb);
  };
  return snap.rows.filter(r =>
    (!q.movedOnly || r.moved) && (q.filter === null || q.filter === r.q) &&
    (r.name.includes(query) || r.code.includes(query) || codeText(r.code).toLowerCase().includes(query)))
    .sort(compare);
}
