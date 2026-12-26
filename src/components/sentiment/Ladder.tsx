import type {CSSProperties} from 'react';
import {fmt, levels, pct} from '../../lib/sentiment.ts';
import type {BoardStats} from '../../shared/types.ts';

const tierColors = ['#4574ee', '#5884ef', '#7099fa', '#87a8fa', '#a2bdfb'];

export function Ladder({board}: {board: BoardStats | null}) {
  const b = board;
  const max = Math.max(1, ...(b ? b.levels.map(row => row.count ?? 0) : []));
  return (
    <section className="card">
      <div className="heading">
        <h2>连板梯队</h2>
        <span id="boardDate">{b ? b.date + ' · 按封板家数' : '暂无涨停统计'}</span>
      </div>
      <div id="levels">
        {!b ? <p className="missing">暂无连板数据</p> : (
          <>
            <div className="skyline"><span>高度</span><span></span><span>家数</span><span>晋级率</span></div>
            {b.levels.map(({level, count, rate}, i) => (
              <div className="tier" key={level}>
                <span>{levels[level - 1]}</span>
                <i style={{'--width': ((count ?? 0) / max * 100) + '%', '--color': tierColors[i]} as CSSProperties} />
                <b>{fmt(count)}</b><span>{pct(rate)}</span>
              </div>
            ))}
          </>
        )}
      </div>
    </section>
  );
}
