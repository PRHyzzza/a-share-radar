import {pct} from '../../lib/sentiment.ts';
import type {BoardStats} from '../../shared/types.ts';

export function Indicators({board}: {board: BoardStats | null}) {
  const b = board;
  const rows: [string, string | number | null | undefined, string, string, string][] = [
    ['触及涨停', b?.touched, '家', '盘中触板总数', ''],
    ['涨停', b?.sealed, '家', '仍封住涨停', 'up'],
    ['炸板', b?.opened, '家', '触板后打开', 'down'],
    ['封板率', pct(b?.sealRate), '', '涨停 / 触板', ''],
    ['最高连板', b?.highest, '板', '按精确板数统计', '']
  ];
  return (
    <section className="card" id="indicators" aria-label="涨停表现">
      {rows.map(([name, value, unit, desc, kind]) => (
        <div className="stat" key={name}>
          <span>{name}</span>
          <b className={kind}>{value ?? '—'}<small>{unit}</small></b>
          <em>{desc}</em>
        </div>
      ))}
    </section>
  );
}
