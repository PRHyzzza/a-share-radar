import {groups, periods} from '../../shared/rotation.ts';
import {Icon} from '../Icon.tsx';
import {Chip} from '../Chip.tsx';
import type {Snapshot, Span} from '../../shared/types.ts';

interface Props {
  snap: Snapshot;
  span: Span;
  focusCode: string | null;
  onHoverCode: (code: string | null) => void;
  onSelect: (code: string) => void;
  onShowAll: () => void;
  onHelp: () => void;
}

export function TrackingPanel({snap, span, focusCode, onHoverCode, onSelect, onShowAll, onHelp}: Props) {
  const list = snap.movers.slice(0, 6);
  return (
    <aside className="card" id="tracking">
      <div className="track-title">
        <Icon name="activity"/><h2>轮动追踪</h2>
        <button id="trackHelp" title="轮动追踪规则" aria-label="轮动追踪规则" onClick={onHelp}><Icon name="info"/></button>
      </div>
      <p id="trackCaption">{periods[span]}跨象限行业 · 按位移排序</p>
      <div id="movers"
        onPointerOver={e => {
          const node = (e.target as HTMLElement).closest<HTMLElement>('[data-code]');
          onHoverCode(node?.dataset.code ?? null);
        }}
        onPointerLeave={() => onHoverCode(null)}>
        {list.length ? list.map((r, i) => (
          <button key={r.code} className={'mover' + (focusCode === r.code ? ' lit' : '')} data-code={r.code}
            aria-label={`${r.name}，${groups[r.prev.q]}转为${groups[r.q]}`} onClick={() => onSelect(r.code)}>
            <span className="rank">0{i + 1}</span>
            <span className="name">{r.name}<small>{r.code.slice(2)}</small></span>
            <span className="shift"><Chip q={r.prev.q}/><Icon name="arrow"/><Chip q={r.q}/></span>
          </button>
        )) : <p className="empty">本期没有行业跨越象限</p>}
      </div>
      <button id="showAll" onClick={onShowAll}>
        {snap.movers.length ? `查看全部 ${snap.movers.length} 个变动行业` : '查看行业明细'}<Icon name="right"/>
      </button>
    </aside>
  );
}
