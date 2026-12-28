import {apiHeaders} from '../lib/access.ts';
import {useState} from 'react';
import {TopBar} from '../components/TopBar.tsx';
import {Modal} from '../components/Modal.tsx';
import {Icon} from '../components/Icon.tsx';
import {useMarketLoad} from '../lib/useMarketLoad.ts';
import {styleNames, stylePairs, horizons, type StyleData} from '../shared/style-data.ts';
import {gain, spread, runLength, side} from '../shared/style-math.ts';
import {validDate} from '../shared/rotation.ts';

const codes = Object.keys(styleNames);
const signed = (x: number | null, unit = '%') => x == null ? '—'
  : (x >= 0.005 ? '+' : '') + (Math.abs(x) < 0.005 ? 0 : x).toFixed(2) + unit;
const tint = (x: number | null) => x == null || Math.abs(x) < 0.005 ? '' : x > 0 ? 'ms-rise' : 'ms-fall';
type Pair = typeof stylePairs[number];
const leader = (pair: Pair, gap: number | null) => gap == null ? '数据不足'
  : side(gap) === 0 ? '持平' : (gap > 0 ? pair.left : pair.right) + '占优';

async function fetchStyles(): Promise<StyleData> {
  const response = await fetch('/api/styles', {
    method: 'POST', headers: apiHeaders(), signal: AbortSignal.timeout(40000)
  });
  const data = await response.json();
  if (!response.ok) throw Error(data?.error || '市场风格同步失败。');
  const {dates, prices} = data as StyleData;
  if (!Array.isArray(dates) || dates.length < 2 || !dates.every((day, i) => validDate(day) && (!i || day > dates[i - 1]))
    || !codes.every(code => Array.isArray(prices?.[code]) && prices[code].length === dates.length &&
      prices[code].every(x => x === null || Number.isFinite(x) && x > 0))) throw Error('风格指数格式异常。');
  return {dates, prices};
}

interface WindowProps {data: StyleData; t: number; n: number}

function HistoryChart({data, t, n, pair}: WindowProps & {pair: Pair}) {
  const [hover, setHover] = useState<number | null>(null);
  const start = Math.max(n, t - 59);
  const points = data.dates.slice(start, t + 1).map((day, i) =>
    ({day, gap: spread(data, pair.a, pair.b, start + i, n)}));
  const max = Math.max(0.01, ...points.map(p => Math.abs(p.gap ?? 0)));
  const active = points[hover ?? points.length - 1];
  const sides = [pair.left, pair.right];
  const wins = [1, -1].map(direction => points.filter(p => side(p.gap) === direction).length);
  const available = points.filter(p => p.gap != null).length;
  return <section className="card ms-history">
    <div className="ms-row">
      <h2>{pair.name} · 强弱变化</h2>
      <span>滚动 {n} 日涨幅差 · 百分点</span>
    </div>
    {!available ? <p className="ms-empty">所选日期前没有足够的可比日线。</p> : <>
      <div className="ms-row ms-legend">
        <div>{sides.map((label, i) => <span key={label} className={i ? 'ms-b' : 'ms-a'}>
          {label}占优 {wins[i]} 天</span>)}</div>
        <span>{active.day}　{leader(pair, active.gap)}　{signed(active.gap, '')}</span>
      </div>
      <div className="ms-plot" onMouseLeave={() => setHover(null)} onBlur={() => setHover(null)}
        role="group" aria-label="逐日滚动涨幅差">
        {points.map((p, i) => <span key={p.day} className={i === hover ? 'ms-hover' : ''}
          tabIndex={i === (hover ?? points.length - 1) ? 0 : -1}
          aria-label={p.day + ' ' + signed(p.gap, ' 个百分点')} onFocus={() => setHover(i)}
          onKeyDown={e => {
            const target = e.key === 'ArrowLeft' ? e.currentTarget.previousElementSibling :
              e.key === 'ArrowRight' ? e.currentTarget.nextElementSibling : null;
            if (target instanceof HTMLElement) { e.preventDefault(); target.focus(); }
          }}
          onMouseEnter={() => setHover(i)}>
          {p.gap == null ? <em/> : side(p.gap) === 0 ? null : <i className={p.gap >= 0 ? 'ms-a' : 'ms-b'}
            style={{height: Math.abs(p.gap) / max * 48 + '%'}}/>}
        </span>)}
      </div>
      <div className="ms-row ms-axis"><span>{points[0].day}</span>
        <span>有效 {available}/{points.length} 天</span><span>{data.dates[t]}</span></div>
    </>}
  </section>;
}

function Comparison({data, t, n}: WindowProps) {
  const [selected, setSelected] = useState(0);
  const pair = stylePairs[selected];
  const ranked = codes.map(code => ({code, value: gain(data, code, t, n)}))
    .sort((a, b) => a.value == null ? Number(b.value != null) : b.value == null ? -1 : b.value - a.value);
  const missing = ranked.filter(r => r.value == null);
  return <>
    {missing.length > 0 && <p className="ms-warning">{missing.map(r => styleNames[r.code]).join('、')}
      缺少 {n} 日比较所需的收盘价，相关指标留空。</p>}
    <div className="ms-cards">
      {stylePairs.map((p, i) => {
        const gap = spread(data, p.a, p.b, t, n);
        const run = runLength(data, p.a, p.b, t, n);
        const tied = side(gap) === 0;
        return <button key={p.name} className="card ms-card" aria-pressed={i === selected} onClick={() => setSelected(i)}>
          <span className="ms-row"><b>{p.name}</b><small>{run && !tied ? '连续 ' + run + ' 天' : '—'}</small></span>
          <span className="ms-row ms-result">
            <strong className={gap == null || tied ? '' : gap > 0 ? 'ms-a' : 'ms-b'}>{leader(p, gap)}</strong>
            <span>{gap == null ? '—' : Math.abs(gap).toFixed(2) + ' 个百分点'}</span>
          </span>
          {[p.a, p.b].map(code => {
            const value = gain(data, code, t, n);
            return <span className="ms-row" key={code}>{styleNames[code]} <b className={tint(value)}>{signed(value)}</b></span>;
          })}
        </button>;
      })}
    </div>
    <HistoryChart key={selected + '-' + t + '-' + n} data={data} t={t} n={n} pair={pair}/>
    <section className="card ms-ranking">
      <div className="ms-row"><h2>代表指数对比</h2><span>按 {n} 日涨幅排序</span></div>
      <div className="ms-scroll">
        <table aria-label="代表指数涨幅与超额">
          <thead><tr><th>指数</th>{horizons.map(h => <th key={h} className={h === n ? 'ms-highlight' : ''}>{h} 日涨幅</th>)}
            <th>{n} 日超额（百分点）</th></tr></thead>
          <tbody>{ranked.map(({code}) => {
            const diff = spread(data, code, '000300.SH', t, n);
            return <tr key={code}><td>{styleNames[code]} <small>{code}</small></td>
              {horizons.map(h => {
                const value = gain(data, code, t, h);
                return <td key={h} className={tint(value) + (n === h ? ' ms-highlight' : '')}>{signed(value)}</td>;
              })}
              <td className={tint(diff)}>{signed(diff, '')}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <p>超额以沪深300为基准。使用价格指数收盘点位，未计入现金分红再投资。各指数成分可能重叠。</p>
    </section>
  </>;
}

export function StylePage() {
  const {data, error, busy, refresh} = useMarketLoad(fetchStyles);
  const [day, setDay] = useState('');
  const [n, setN] = useState(5);
  const [modal, setModal] = useState<'help' | 'source' | null>(null);
  const t = data ? day && data.dates.includes(day) ? data.dates.indexOf(day) : data.dates.length - 1 : -1;
  return <>
    <TopBar live={!!data} feedName="同花顺日线" onHelp={() => setModal('help')} onSource={() => setModal('source')}>
      <a href="./index.html"><Icon name="grid"/>行业轮动</a>
      <a href="./index.html#rows"><Icon name="list"/>行业明细</a>
      <a className="active" href="./style.html" aria-current="page"><Icon name="style"/>市场风格</a>
      <a href="./radar.html"><Icon name="radar"/>主线雷达</a>
      <a href="./sentiment.html"><Icon name="activity"/>市场情绪</a>
    </TopBar>
    <main className="wrap ms-page">
      <section className="headline">
        <h1>市场风格</h1>
        <div className="buttons">
          {data && <div className="dates">
            <button aria-label="上一交易日" disabled={t <= 0} onClick={() => setDay(data.dates[t - 1])}><Icon name="left"/></button>
            <label className="date-label"><Icon name="calendar"/>{data.dates[t]}
              <select aria-label="选择风格交易日" value={data.dates[t]} onChange={e => setDay(e.target.value)}>
                {data.dates.slice().reverse().map(d => <option key={d}>{d}</option>)}
              </select>
            </label>
            <button aria-label="下一交易日" disabled={t === data.dates.length - 1} onClick={() => setDay(data.dates[t + 1])}><Icon name="right"/></button>
          </div>}
          <button className="primary" aria-label={data ? '刷新行情' : '同步同花顺'} disabled={busy} onClick={refresh}>
            <Icon name="refresh"/><span>{busy ? '同步中…' : data ? '刷新行情' : '重试'}</span>
          </button>
        </div>
      </section>
      {error && <p role="alert" className="ms-warning">{error}{data && ' 已保留上次行情。'}</p>}
      {busy && !data && <p role="status">正在同步交易日历和风格指数…</p>}
      {data && <>
        <div className="ms-row ms-tools">
          <div className="segments" aria-label="比较周期">{horizons.map(h =>
            <button key={h} aria-pressed={n === h} className={n === h ? 'active' : ''} onClick={() => setN(h)}>{h} 日</button>)}</div>
          {t < data.dates.length - 1 ? <button onClick={() => setDay('')}>返回最新收盘日</button> : <span>截至已收盘交易日</span>}
        </div>
        <Comparison data={data} t={t} n={n}/>
      </>}
    </main>
    {modal && <Modal open title={modal === 'help' ? '指标说明' : '数据来源'} onClose={() => setModal(null)}>
      {modal === 'help' ? <>
        <h3>市场偏好怎么看</h3>
        <p>用前一个指数的区间涨幅减去后一个指数的区间涨幅。正值表示前者占优，负值表示后者占优。相对占优也可能只是跌得更少。卡片展示差距的绝对值，图中保留正负号。</p>
        <p>红利用上证红利代表，科技用中证全指信息技术代表。国证价值与国证成长比较投资风格，沪深300与中证1000比较规模。三个维度独立计算。</p>
        <h3>连续天数与历史</h3>
        <p>连续天数统计截至所选日，同一方按所选周期连续占优的交易日数。差距小于 0.005 个百分点按持平展示，持平或缺值中断。图表最多显示近 60 次比较，灰点代表缺值。连续天数受可用历史区间限制。</p>
      </> : <p>通过同花顺交易日历和批量指数日线读取 10 个指数，按上海时间 15 点切换收盘日，缓存 5 分钟。缺失的收盘价不会用其他日期替代。</p>}
    </Modal>}
  </>;
}
