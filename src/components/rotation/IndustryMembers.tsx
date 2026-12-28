import {apiHeaders, access} from '../../lib/access.ts';
import {useEffect, useState} from 'react';
import type {IndustryDetail} from '../../shared/industry.ts';
import type {LimitPoolPayload} from '../../shared/limit-pools.ts';
import {pct} from '../../lib/format.ts';
import {day, time} from '../../lib/sentiment.ts';

async function query<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: 'POST', headers: apiHeaders(), signal: AbortSignal.any([signal, AbortSignal.timeout(45000)])
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || '行业详情加载失败。');
  return result;
}

export function IndustryMembers({code, closeDate, historical = false}: {code: string; closeDate: string; historical?: boolean}) {
  const storage = access.mode === 'public' ? '个人' : '本机';
  const [detail, setDetail] = useState<IndustryDetail>();
  const [limits, setLimits] = useState<Set<string>>();
  const [issue, setIssue] = useState('');
  const [retry, setRetry] = useState(0);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (historical && !retry) return;
    const ctrl = new AbortController();
    async function load() {
      setIssue('');
      setLimits(undefined);
      setDetail(undefined);
      const current = await query<IndustryDetail>(historical
        ? 'industry/archive?date=' + closeDate + '&code=' + encodeURIComponent(code)
        : 'industry/detail?code=' + encodeURIComponent(code), ctrl.signal);
      if (historical && (!current?.verified || current.date !== closeDate))
        throw Error((access.mode === 'public' ? '个人存档中' : '本机') + '没有这一天的行业成分记录。');
      if (ctrl.signal.aborted) return;
      setDetail(current);
      if (historical || !current.verified) return;
      const pool = await query<LimitPoolPayload>('sentiment/pools?kind=up&date=' + current.date, ctrl.signal);
      if (pool.date !== current.date || pool.kind !== 'up') throw Error('涨停池日期不一致。');
      if (!ctrl.signal.aborted) setLimits(new Set(pool.items.map(row => row.thscode)));
    }
    load().catch((err: Error) => {
      if (!ctrl.signal.aborted) setIssue(/^[一-鿿]/.test(err.message) ? err.message : '行情暂不可用。');
    });
    return () => ctrl.abort();
  }, [code, closeDate, historical, retry]);

  if (historical && !retry) return <p className="note">历史回看不展示当前成分股，以免混入今天的成分关系。
    <button className="inline" onClick={() => setRetry(1)}>查看{storage}当日存档</button></p>;

  const count = detail?.members.filter(m => limits?.has(m.code)).length;
  return (
    <section className="members">
      <h3>{historical ? '历史成分表现 · ' + storage + '存档' : '当前成分表现'}</h3>
      {issue && <p role="status">{issue} <button className="inline" onClick={() => setRetry(n => n + 1)}>重试</button></p>}
      {!detail && !issue && <p role="status">正在加载成分与行情快照…</p>}
      {detail && <>
        <p className="note">快照 {detail.date}{day(detail.timestamp) === detail.date ? ' ' + time(detail.timestamp) : ''}
          {!detail.verified ? ' · 日期未核实，暂停匹配涨停池' :
            detail.date !== closeDate ? ' · 与轮动收盘日不同，单独展示' : ''}</p>
        <div className="member-stats">
          <span>上涨 / 有效<b>{detail.up} / {detail.total}</b></span>
          <span>上涨占比<b>{detail.total ? (100 * detail.up / detail.total).toFixed(1) + '%' : '—'}</b></span>
          <span>中位涨幅<b>{detail.median == null ? '—' : pct(detail.median)}</b></span>
          <span>涨停家数<b>{limits ? count : historical || issue || !detail.verified ? '—' : '…'}</b></span>
        </div>
        <p>共 {detail.members.length} 只 · 成交额前五占比 {detail.concentration == null ? '—' : (detail.concentration * 100).toFixed(1) + '%'}
          {' · '}成分股成交额占全 A {detail.marketShare == null ? '—' : (detail.marketShare * 100).toFixed(2) + '%'}</p>
        <table aria-label="成分股成交额排名">
          <thead><tr><th>名称 / 代码</th><th>涨跌幅</th><th>成交额（亿）</th></tr></thead>
          <tbody>{detail.members.slice(0, all ? undefined : 5).map(m => (
            <tr key={m.code}><td>{m.name}{limits?.has(m.code) && <em>涨停</em>}<small>{m.code}</small></td>
              <td className={!m.change ? '' : m.change > 0 ? 'up' : 'down'}>{m.change == null ? '—' : pct(m.change)}</td>
              <td>{m.turnover == null ? '—' : (m.turnover / 1e8).toFixed(2)}</td></tr>
          ))}</tbody>
        </table>
        {detail.members.length > 5 && <button className="inline" onClick={() => setAll(v => !v)}>{all ? '收起' : '查看全部成分股'}</button>}
      </>}
    </section>
  );
}
