import {useState} from 'react';
import {callNames} from '../shared/brief.ts';
import {compare, type Verification} from '../shared/verification.ts';
import type {RotationStudy} from '../shared/rotation-study.ts';
import {sectors} from '../shared/rotation.ts';
import {displayChange} from '../shared/brief-cycle.ts';

const percent = (v: number | null) => v == null ? '—' : (v * 100).toFixed(1) + '%';
const number = (v: number | null) => v == null ? '—' : displayChange(v);
const metric = (v: number | null, n: number, total: number) =>
  <>{percent(v)} <small>({n}/{total})</small></>;

interface Props {
  data: Verification;
  busy: boolean;
  market: boolean;
  onUpdate: (action:'verify' | 'study') => void;
  onOpen: (id:string, reportId?:string) => void;
}

export function BriefVerification({data:{samples,study},busy,market,onUpdate,onOpen}: Props) {
  const models = [...new Set(samples.flatMap(s => s.calls.map(c => c.model)))].sort();
  const [excluded, setExcluded] = useState<string[]>([]);
  const chosen = models.filter(m => !excluded.includes(m));
  const {matched, scores, unverified} = compare(samples, chosen);
  const valid = new Set(matched);
  return <div className="bv">
    <section className="card" aria-label="风格模型比较">
      <div className="bf-actions">
        <h2>次日风格 · 模型与规则</h2>
        <button className="bv-action" disabled={busy || !market || !samples.some(s => s.actual === null)}
          onClick={()=>onUpdate('verify')}>补验历史风格</button>
      </div>
      <p>逐组核对下一交易日收盘的滚动 5 日涨幅差是否延续原方向。持平或反向算未延续。补验只查询风格日线，不调用模型。</p>
      {models.length > 0 && <div className="bv-models">{models.map(m =>
        <label key={m}><input type="checkbox" checked={chosen.includes(m)}
          disabled={chosen.length === 1 && chosen[0] === m}
          onChange={e=>setExcluded(e.target.checked ? excluded.filter(x=>x!==m) : [...excluded,m])}/>{m}</label>)}</div>}
      <div className="bv-metrics">
        <div>候选样本<strong>{samples.length}</strong></div>
        <div>共同有效样本<strong>{matched.length}</strong></div>
        <div>有效交易日<strong>{new Set(matched.map(s=>s.date)).size}</strong></div>
        <div>未验证比例<strong>{percent(unverified)}</strong></div>
      </div>
      {!models.length ? <p>暂无结构化判断。请在下一交易日 09:15 前，为当天首份有风格方向的原快照手动生成研判。旧版文字和事件快照不参与评分。</p> :
        <div className="bv-scroll"><table aria-label="共同样本统计">
          <thead><tr><th>判断来源</th><th>有效样本</th><th>命中率</th><th>误报率</th><th>判断延续中的误报占比</th></tr></thead>
          <tbody>{scores.map(s=><tr key={s.model ?? ''}>
            <td>{s.model ?? '规则 · 延续原方向'}</td><td>{matched.length}</td>
            <td>{metric(s.hit,s.correct,matched.length)}</td><td>{metric(s.falseRate,s.falsePositive,s.negative)}</td>
            <td>{metric(s.falseShare,s.falsePositive,s.alerts)}</td>
          </tr>)}</tbody>
        </table></div>}
      <details><summary>样本和指标怎么算</summary>
        <p>每个交易日取第一份方向明确的原快照，每组风格算一条。每个模型只取这份快照的首版 v5 判断。快照和报告都须早于下一交易日 09:15。缺价、未收盘、缺少判断、逾时或不判断，均不进入共同样本。</p>
        <p>未验证比例 = 未进入共同样本的条数 ÷ 候选条数。命中率 = 正确条数 ÷ 共同有效条数。误报指判断延续但实际未延续，误报率以实际未延续数为分母，最后一列以判断延续数为分母。分母为零显示 —。</p>
      </details>
      {!!samples.length && <details><summary>逐条核对 · {samples.length} 条</summary>
        <p>点击日期查看原快照，点击模型判断查看对应的首版报告。</p>
        <div className="bv-scroll bv-rows"><table aria-label="风格样本">
          <thead><tr><th>原快照</th><th>风格</th><th>核验日</th><th>实际</th>{chosen.map(m=><th key={m}>{m}</th>)}<th>纳入</th></tr></thead>
          <tbody>{samples.map((s,i)=><tr key={i}>
            <td><button className="inline" disabled={busy} onClick={()=>onOpen(s.id)}>{s.date}</button></td>
            <td>{s.label}</td><td>{s.next ?? '—'}</td><td>{s.actual === null ? (s.next ? '缺价' : '未核验') : s.actual ? '延续' : '未延续'}</td>
            {chosen.map(m=>{
              const item = s.calls.find(c=>c.model===m);
              return <td key={m}>{!item ? '无判断' :
                <button className="inline" disabled={busy} onClick={()=>onOpen(s.id,item.reportId)}>
                  {item.call === 'late' ? '逾时' : callNames[item.call]}
                </button>}</td>;
            })}<td>{valid.has(s) ? '是' : '否'}</td>
          </tr>)}</tbody>
        </table></div>
      </details>}
    </section>
    <section className="card" aria-label="轮动历史验证">
      <div className="bf-actions"><h2>改善 → 领先 · 后续超额收益</h2>
        <button className="bv-action" disabled={busy || !market} onClick={()=>onUpdate('study')}>更新 ETF 统计</button>
      </div>
      <p>固定 {Object.keys(sectors).length} 只行业 ETF，相邻交易日从改善进入领先记一次。再次进入单独计数，重叠窗口保留，样本可能相关。更新会使用同花顺日线额度。</p>
      {study ? <Distribution study={study}/> : <p>暂无统计。更新后可查看相对沪深 300 的 5、10、20 日超额收益。</p>}
    </section>
  </div>;
}

function Distribution({study}: {study:RotationStudy}) {
  const {events, stats} = study;
  return <>
    <p>日线 {study.start} 至 {study.end} · {events.length} 次进入 · 单位为百分点</p>
    {study.skipped > 0 && <p>有 {study.skipped} 组 ETF 与交易日因象限缺价而跳过。</p>}
    <div className="bv-scroll"><table aria-label="超额收益分布">
      <thead><tr><th>持有期</th><th>有效</th><th>未到期</th><th>缺价</th><th>最小</th><th>P25</th><th>中位数</th><th>P75</th><th>最大</th><th>正 / 零 / 负</th></tr></thead>
      <tbody>{stats.map(s=><tr key={s.span}>
        <td>{s.span} 日</td><td>{s.valid}</td><td>{s.pending}</td><td>{s.missing}</td>
        <td>{number(s.min)}</td><td>{number(s.p25)}</td><td><strong>{number(s.median)}</strong></td>
        <td>{number(s.p75)}</td><td>{number(s.max)}</td><td>{s.positive} / {s.flat} / {s.negative}</td>
      </tr>)}</tbody>
    </table></div>
    <p>按进入日收盘至第 N 个交易日收盘的 ETF 涨幅减沪深 300 涨幅计算。各期分别统计，缺价不顺延。前 21 个交易日用于计算象限。结果仅描述历史样本。</p>
    {!!events.length && <details><summary>查看进入记录 · {events.length} 条</summary>
      <div className="bv-scroll bv-rows"><table aria-label="进入记录">
        <thead><tr><th>进入日</th><th>行业 ETF</th><th>5 日</th><th>10 日</th><th>20 日</th></tr></thead>
        <tbody>{[...events].sort((a,b)=>b.date.localeCompare(a.date)).map(e=><tr key={e.date + e.code}>
          <td>{e.date}</td><td>{e.name} · {e.code}</td>
          {stats.map(s=><td key={s.span}>{number(e.returns[s.span])}</td>)}
        </tr>)}</tbody>
      </table></div>
    </details>}
  </>;
}
