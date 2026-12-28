import {useState} from 'react';
import {stockCode, type CloseSnapshot, type Finding} from '../shared/brief.ts';

type Props = {
  snap: CloseSnapshot;
  finding?: Finding;
  busy: boolean;
  canQuery: boolean;
  onQuery: (code: string) => void;
  onOriginal: (id: string) => void;
};

export const stamp = (n: number) => new Date(n + 28800000).toISOString().slice(0, 19).replace('T', ' ');

export function BriefEvents({snap, finding, busy, canQuery, onQuery, onOriginal}: Props) {
  const {events} = snap;
  const options = Object.entries(snap.themes?.stocks ?? {}).sort(([a,x],[b,y]) =>
    (y.level ?? -1) - (x.level ?? -1) || a.localeCompare(b));
  const [code, setCode] = useState(events?.code ?? options[0]?.[0] ?? '');
  const stock = snap.themes?.stocks[code];
  return <section className="card bf-events" aria-label="个股事件">
    <div className="bf-actions">
      <h2>个股事件</h2>
      <input aria-label="个股代码" placeholder="如 600519.SH" list="event-stocks" value={code}
        maxLength={9} disabled={busy || !canQuery} onChange={e => setCode(e.target.value.trim().toUpperCase())}/>
      <datalist id="event-stocks">{options.map(([id,s]) =>
        <option key={id} value={id}>{s.name}{s.level != null ? ' · ' + s.level + ' 板' : ' · 炸板'}</option>)}</datalist>
      {stock && <strong>{stock.name}</strong>}
      <button className="be-query" disabled={busy || !canQuery || !stockCode.test(code)}
        onClick={()=>onQuery(code)}>查询并另存</button>
      {events && <button className="inline" disabled={busy} onClick={()=>onOriginal(events.originalId)}>返回原快照</button>}
    </div>
    <p>输入含交易所后缀的代码{options.length ? '，或从当日触板股中选择' : ''}。当日查龙虎榜、异动、公告、新闻和重点监控，跨日只查异动和新闻。查询消耗同花顺额度，各取首屏，另存为新快照。</p>
    {events && <>
      <div className="be-meta">
        <strong>{snap.themes?.stocks[events.code]?.name} {events.code} · 事件截至 {stamp(events.cutoff)}</strong>
        <p>原行情保存于 {stamp(events.originalCaptured)}。盘后或未标发布时间的信息仅供复盘，不能据此认定涨跌原因。</p>
        <div>{events.coverage.map(note => <span key={note}>{note}</span>)}</div>
      </div>
      {finding && <div className="bf-finding"><strong>AI 假设 · </strong>{finding.text}{finding.refs.map(id =>
        <a key={id} href={'#e-' + id} aria-label={'查看证据 ' + id}>{id}</a>)}</div>}
      {snap.evidence.filter(e => e.area === 'events').map(e =>
        <div key={e.id} className="bf-item" id={'e-' + e.id} tabIndex={-1}>
          <b>{e.id}</b><div><strong>{e.label}</strong><span>{e.value}</span>
            {e.detail && <p>{e.detail}</p>}
            <footer><small>{e.source}</small>
              {e.url && /^https?:\/\//i.test(e.url) && <a href={e.url} target="_blank" rel="noopener noreferrer">查看原文 ↗</a>}
            </footer>
          </div>
        </div>)}
    </>}
  </section>;
}
