import {useState} from 'react';
import type {CloseSnapshot} from '../shared/brief.ts';
import {usableBreadth, type ThemeReview, type ThemeTrack} from '../shared/theme-life.ts';
import {GroupNote, GroupStocks} from './ThemeGroups.tsx';

const signed = (value: number | null, unit: string) => value == null ? '—' : (value > 0 ? '+' : '') + value.toFixed(2) + unit;

function Track({track, review, evidence}: {track: ThemeTrack; review: ThemeReview; evidence: string}) {
  const {group, days, industries} = track;
  const [index, setIndex] = useState(days.length - 1);
  const day = days[index], date = review.dates.at(-1);
  return <div className="tg-track">
    <div className="tg-heading"><h3>核心概念 · {group.anchor.name}</h3>
      <span>{group.anchor.code.slice(2)}.TI</span><a href={'#e-' + evidence}>查看证据 {evidence}</a></div>
    <div className="tg-days">{review.dates.map((d, i) => {
      const entry = days[i];
      return <button key={d} aria-label={d + ' ' + (entry ? entry.stage ?? '暂无法判断' : '无记录')}
        aria-pressed={index === i} onClick={() => setIndex(i)}>
        <span>{d.slice(5).replace('-', '/')}</span><strong>{entry ? entry.stage ?? '待判断' : '—'}</strong>
        <span>{entry ? entry.up + ' 涨停' : '无记录'}</span>
      </button>;
    })}</div>
    <div className="tg-day" aria-live="polite">
      <strong>{review.dates[index]}　{day?.stage ?? '暂无法判断'}</strong>
      {day ? <>
        <p>{day.reason}</p>
        <div className="tg-stats">
          <span>首板 / 连板 <b>{day.first} / {day.up - day.first}</b></span>
          <span>最高板 <b>{day.peak ?? '—'}</b></span>
          <span>炸板 <b>{day.broken}</b></span>
          <span>封板率 <b>{day.sealRate == null ? '—' : (day.sealRate * 100).toFixed(1) + '%'}</b></span>
          <span>5 日超额 <b>{signed(day.excess, ' 个百分点')}</b></span>
          <span>5 日成交额环比 <b>{signed(day.amount, '%')}</b></span>
          <span>成分上涨 / 有效 / 全部 <b>{day.breadth ?
            [day.breadth.up, day.breadth.valid, day.breadth.total].join(' / ') : '—'}</b></span>
        </div>
        {day.counter.map(c => <p className="tg-counter" key={c}>反例 · {c}</p>)}
        {(day.amount == null || day.excess == null) && <small>概念日线或成交额缺失。 </small>}
        {usableBreadth(day.breadth) == null && <small>{day.breadth ? '有效成分覆盖不足，广度未参与判断。' : '无可用收盘成分存档。'}</small>}
      </> : <p>当日雷达缺档或没有这个概念的有效记录，未按零家处理。</p>}
    </div>
    <div className="tg-heading"><h3>关联行业</h3><span>快照日 {date} · 对比 5 日前</span></div>
    {industries.length ? industries.map(({code, name, shared, rotation:r}) => <div className="tg-sector" key={code}>
      {r ? <a href={'./index.html?industry=' + code + '&date=' + date}>{name} ↗</a> : <strong>{name}</strong>}
      <span>交集 {shared} 只</span>
      {r ? <><span>{r.from} → {r.to} · 连续 {r.streak} 日</span><span>超额 {signed(r.excess,' 个百分点')}</span>
        <span>成交额 {signed(r.amount,'%')}</span></> : <span>无可比行业日线</span>}
    </div>) : <p>没有匹配到行业归属。</p>}
    <details className="tg-detail"><summary>原始概念与去重名单 · {group.concepts.length} 个概念 · {group.up.length} 涨停 / {group.broken.length} 炸板</summary>
      <GroupStocks group={group} stocks={review.stocks}/>
    </details>
  </div>;
}

export function BriefThemes({snap}: {snap: CloseSnapshot}) {
  const [index, setIndex] = useState(0);
  const review = snap.themes;
  if (!review?.tracks.length) return snap.rules === 'close-v3' ? <section className="card tg-review">
    <h2>主线生命周期</h2>
    <p>{snap.date} {review ? '暂无可跟踪的题材。' : '没有可核实的收盘雷达记录。'}收盘后同步可逐日积累。
      <a href="./radar.html">查看当前雷达与归并名单 ↗</a></p>
    {review && <GroupNote broad={review.broad}/>}
  </section> : null;
  return <section className="card tg-review" aria-label="主线生命周期">
    <div className="tg-heading"><h2>主线生命周期</h2><span>{snap.date} · 跟踪 {review.tracks.length} / {review.groupCount} 组</span>
      <a href="./radar.html">当前雷达 ↗</a></div>
    <p>组内涨停数用于排序。跨日只比较同一核心概念，选日期查看当日依据。名单和关联行业固定为快照日。</p>
    <div className="tg-layout">
      <div className="tg-list">{review.tracks.map(({group:g, days}, i) => <button key={g.anchor.code} aria-pressed={i === index}
        onClick={() => setIndex(i)}>
        <strong>{g.anchor.name}</strong><b>{days.at(-1)?.stage ?? '待判断'}</b>
        <span>{g.concepts.length} 个概念 · 组内 {g.up.length} 涨停 / {g.broken.length} 炸板</span>
      </button>)}</div>
      <Track key={index} review={review} track={review.tracks[index]} evidence={'T' + (index+1)}/>
    </div>
    <details className="tg-detail"><summary>归并、选样与行业口径</summary>
      <GroupNote broad={review.broad}/>
      <p>取去重涨停数前四组，再补一组多概念题材和一组核心概念涨停减少较多的题材。关联行业按组内涨停和炸板股与行业的交集取前三，超额相对沪深300。有效成分至少 5 只且覆盖三分之二才参与判断。</p>
    </details>
  </section>;
}
