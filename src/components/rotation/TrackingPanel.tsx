import {useState} from 'react';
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
  onShowAll: (changes: boolean) => void;
  onHelp: () => void;
}

type TrackView = 'movers' | 'roundTrips' | 'streak';

const views: [TrackView, string, string, string][] = [
  ['movers', '跨象限', 'trackMovers', '跨象限行业榜'],
  ['roundTrips', '区间往返', 'trackRoundTrips', '区间往返行业榜'],
  ['streak', '持续天数', 'trackStreak', '当前象限连续交易日榜']
];

export function TrackingPanel({snap, span, focusCode, onHoverCode, onSelect, onShowAll, onHelp}: Props) {
  const [view, setView] = useState<TrackView>('movers');
  const movers = snap.movers.slice(0, 6);
  const trips = snap.rows.filter(r => r.roundTrips > 0)
    .sort((a, b) => b.roundTrips - a.roundTrips || b.switches - a.switches ||
      b.distance - a.distance || a.code.localeCompare(b.code))
    .slice(0, 6);
  const streaks = [...snap.rows]
    .sort((a, b) => b.streak - a.streak || b.distance - a.distance || a.code.localeCompare(b.code))
    .slice(0, 6);
  const caption = view === 'movers'
    ? periods[span] + '跨象限行业 · 按位移排序'
    : view === 'roundTrips'
      ? periods[span] + '区间往返 · 按往返次数排序'
      : '当前象限连续交易日 · 按连续天数排序';
  const showAllText = view === 'movers' && snap.movers.length
    ? `查看全部 ${snap.movers.length} 个变动行业`
    : '查看行业明细';
  return (
    <aside className="card" id="tracking">
      <div className="track-title">
        <Icon name="activity"/><h2>轮动追踪</h2>
        <button id="trackHelp" title="轮动追踪规则" aria-label="轮动追踪规则" onClick={onHelp}><Icon name="info"/></button>
      </div>
      <div className="segments" role="tablist" aria-label="轮动追踪视图"
        style={{margin: '12px 0 0', alignSelf: 'flex-start'}}>
        {views.map(([key, label, id, title]) => (
          <button key={key} id={id} role="tab" title={title} data-view={key}
            aria-selected={view === key} className={view === key ? 'active' : ''}
            style={{padding: '3px 10px', fontSize: 12}} onClick={() => setView(key)}>{label}</button>
        ))}
      </div>
      <p id="trackCaption">{caption}</p>
      <div id="movers" data-view={view}
        onPointerOver={e => {
          const node = (e.target as HTMLElement).closest<HTMLElement>('[data-code]');
          onHoverCode(node?.dataset.code ?? null);
        }}
        onPointerLeave={() => onHoverCode(null)}>
        {view === 'movers' && (movers.length ? movers.map((r, i) => (
          <button key={r.code} className={'mover' + (focusCode === r.code ? ' lit' : '')} data-code={r.code}
            aria-label={`${r.name}，${groups[r.prev.q]}转为${groups[r.q]}`} onClick={() => onSelect(r.code)}>
            <span className="rank">0{i + 1}</span>
            <span className="name">{r.name}<small>{r.code.slice(2)}</small></span>
            <span className="shift"><Chip q={r.prev.q}/><Icon name="arrow"/><Chip q={r.q}/></span>
          </button>
        )) : <p className="empty">本期没有行业跨越象限</p>)}
        {view === 'roundTrips' && (trips.length ? trips.map((r, i) => (
          <button key={r.code} className={'mover' + (focusCode === r.code ? ' lit' : '')} data-code={r.code}
            aria-label={`${r.name}，${periods[span]}内往返${r.roundTrips}次`} onClick={() => onSelect(r.code)}>
            <span className="rank">0{i + 1}</span>
            <span className="name">{r.name}<small>{r.code.slice(2)} · 往返 {r.roundTrips} 次 · 切换 {r.switches} 次</small></span>
            <span className="shift" style={{gap: 8}}><Chip q={r.q}/></span>
          </button>
        )) : <p className="empty">本期没有区间往返行业</p>)}
        {view === 'streak' && (streaks.length ? streaks.map((r, i) => (
          <button key={r.code} className={'mover' + (focusCode === r.code ? ' lit' : '')} data-code={r.code}
            aria-label={`${r.name}，${groups[r.q]}连续${r.streak}个交易日`} onClick={() => onSelect(r.code)}>
            <span className="rank">0{i + 1}</span>
            <span className="name">{r.name}<small>{r.code.slice(2)} · 连续 {r.streak} 日 · {r.entered.slice(5)} 进入</small></span>
            <span className="shift" style={{gap: 8}}><Chip q={r.q}/></span>
          </button>
        )) : <p className="empty">暂无连续轨迹</p>)}
      </div>
      <button id="showAll" onClick={() => onShowAll(view === 'movers' && snap.movers.length > 0)}>
        {showAllText}<Icon name="right"/>
      </button>
    </aside>
  );
}
