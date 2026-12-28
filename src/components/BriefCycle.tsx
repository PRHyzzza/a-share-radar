import {useState} from 'react';
import type {CloseSnapshot} from '../shared/brief.ts';
import {cycleRiskNames, displayChange, type CycleDay, type Phase} from '../shared/brief-cycle.ts';
import {stylePairs} from '../shared/style-data.ts';
import {side} from '../shared/style-math.ts';

const tone: Record<Phase, string> = {
  冰点: 'cold', 退潮: 'cold', 修复: 'recover', 启动: 'recover', 主升: 'rise', 高潮: 'rise', 分歧: 'mixed'
};
const pct = (value: number | null, scale = 1) => value == null ? '—' : displayChange(scale * value) + '%';

function Timeline({days}: {days: CycleDay[]}) {
  const [index, setIndex] = useState(days.length - 1);
  const selected = days[index];
  const latest = index === days.length - 1;
  return <section className="card bf-cycle" aria-label="周期时间轴">
    <div className="bc-head">
      <h2>周期候选</h2>
      <span>近 {days.length} 个交易日 · {days.filter(d => d.phase).length} 日匹配规则</span>
      <button className="inline" disabled={latest} onClick={() => setIndex(days.length - 1)}>回到快照日</button>
    </div>
    <div className="bc-days">
      {days.map((day, i) => <button key={day.date} type="button" aria-pressed={i === index}
        aria-label={day.date + ' ' + (day.phase ?? '暂无法判断')} onClick={() => setIndex(i)}
        className={day.phase ? tone[day.phase] : ''}>
        <span>{day.date.slice(5).replace('-', '/')}</span>
        <b>{day.phase ?? '—'}</b>
      </button>)}
    </div>
    <div className="bc-detail" aria-live="polite">
      <div className="bc-head">
        <h3>{selected.date}　{selected.phase ?? '暂无法判断'}</h3>
        <span>沪深300 当日 {pct(selected.change)} · 近 3 日 {pct(selected.recent)}</span>
        <span>封板 {selected.sealed ?? '—'} 家</span>
        <span>封板率 {pct(selected.sealRate, 100)}</span>
        <span>最高板 {selected.highest ?? '—'}</span>
        <span>上涨占比 {pct(selected.breadth, 100)}</span>
      </div>
      <p>{selected.reason}</p>
      {selected.counter && <p>反例 · {selected.counter}</p>}
      {selected.risks.map(({id, detail}) => <p className="bc-alert" key={id}>{cycleRiskNames[id]} · {detail}</p>)}
      {!!selected.missing.length && <p>缺少{selected.missing.join('、')}</p>}
    </div>
    <small>选择日期查看当日依据。横线表示数据不足或没有匹配规则。阶段仅供复盘，下方指标均为快照日数据。</small>
  </section>;
}

function StyleComparison({gaps}: {gaps: NonNullable<CloseSnapshot['styleGaps']>}) {
  return <div>
    <h2>风格对照</h2>
    <table aria-label="风格涨幅差">
      <thead><tr><th>指数对</th><th>近 5 日</th><th>近 20 日</th><th>方向</th></tr></thead>
      <tbody>{gaps.map(({short, medium}, i) => {
        const {name, left, right} = stylePairs[i];
        const a = side(short), b = side(medium);
        const label = a === null || b === null ? '缺价' : !a || !b ? '含持平' : a === b ? '一致' : '分歧';
        function gap(n: number | null) {
          if (n === null) return '—';
          return side(n) === 0 ? '持平' : (n > 0 ? left : right) + ' +' + Math.abs(n).toFixed(2);
        }
        return <tr key={name}>
          <td>{short == null && medium == null ? name : <a href={'#e-S' + (i + 1)}>{name}</a>}</td>
          <td>{gap(short)}</td><td>{gap(medium)}</td>
          <td>{label === '分歧' ? <a className="bc-alert" href={'#e-D' + i}>{label}</a> : label}</td>
        </tr>;
      })}</tbody>
    </table>
    <small>显示领先方及涨幅差，单位为百分点。点击指数对查看双方涨跌幅。</small>
  </div>;
}

export function BriefCycle({snap}: {snap: CloseSnapshot}) {
  const {cycle, styleGaps} = snap;
  if (!cycle?.length || !styleGaps) return null;
  const day = cycle.at(-1)!, prev = cycle.at(-2);
  const risks = [
    {id: 'R4', name: cycleRiskNames.R4, rule: '前日最高至少五板，回落两板及以上', ready: day.highest != null && prev?.highest != null},
    {id: 'R5', name: cycleRiskNames.R5, rule: '上涨占比较前日下降至少 15 个百分点', ready: day.breadth != null && prev?.breadth != null},
    {id: 'R2', name: '行业量价背离', rule: '额比 ≥ 1.5 时下跌，或 ≤ 0.8 时上涨', ready: false}
  ];
  return <>
    <Timeline days={cycle}/>
    <section className="card bc-review" aria-label={'快照日 ' + snap.date}>
      <StyleComparison gaps={styleGaps}/>
      <div>
        <h2>风险跟踪 <small>{snap.date}</small></h2>
        {risks.map(({id, name, rule, ready}) => {
          const e = snap.evidence.find(item => item.id === id);
          return <div className="bc-risk" key={id}>
            <div><strong>{name}</strong><small>{rule}</small></div>
            {e ? <a href={'#e-' + id} className={e.triggered ? 'bc-alert' : ''}>{e.value}</a> : <span>{ready ? '未触发' : '数据不足'}</span>}
          </div>;
        })}
      </div>
    </section>
  </>;
}
