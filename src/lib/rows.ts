import {codeText} from './format.ts';
import type {RotationRow, Snapshot, SortKey} from '../shared/types.ts';

export type RowScope = 'all' | 'moved' | 'newLead' | 'keepLead';

export interface RowQuery {
  filter: number | null;
  movedOnly: boolean;
  scope?: RowScope;
  query: string;
  sort: SortKey;
  descending: boolean;
}

/** Not leading on the comparison day, leading now. */
export function isNewLeader(row: RotationRow): boolean {
  return row.q === 0 && row.prev.q !== 0;
}

/** Leading on the comparison day and every trading day through now, with no missing-day gap. */
export function isPersistentLeader(row: RotationRow, span: number): boolean {
  return row.q === 0 && row.prev.q === 0 && row.streak >= span + 1;
}

function matchesScope(row: RotationRow, scope: RowScope, span: number): boolean {
  switch (scope) {
    case 'moved': return row.moved;
    case 'newLead': return isNewLeader(row);
    case 'keepLead': return isPersistentLeader(row, span);
    default: return true;
  }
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
  const scope = q.scope ?? (q.movedOnly ? 'moved' : 'all');
  return snap.rows.filter(r => matchesScope(r, scope, snap.span) &&
    (q.filter === null || q.filter === r.q) &&
    (r.name.includes(query) || r.code.includes(query) || codeText(r.code).toLowerCase().includes(query)))
    .sort(compare);
}
