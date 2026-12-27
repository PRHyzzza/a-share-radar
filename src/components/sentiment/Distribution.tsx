import {bins, fmt, pct, sign} from '../../lib/sentiment.ts';
import type {MarketSnapshot} from '../../shared/types.ts';

export function Distribution({market}: {market: MarketSnapshot | null}) {
  const m = market;
  const coverage = m?.turnoverCoverage;
  let body;
  if (!m) {
    body = <p className="missing">全市场快照不可用</p>;
  } else {
    const max = Math.max(...m.bins);
    const bars = m.bins.map((n, i) => {
      const color = i < 4 ? '#15996e' : i > 4 ? '#e4584f' : '#93a2b8';
      const h = n === 0 ? 0 : Math.max(2, 102 * n / max);
      return (
        <div key={i} className="bin" style={{color}} title={bins[i] + (i === 4 ? '' : '%') + ' · ' + fmt(n) + ' 家'}>
          {fmt(n)}<i style={{height: h + 'px'}} /><small>{bins[i]}</small>
        </div>
      );
    });
    body = (
      <>
        <div className="legend">
          <span className="down">下跌 <b>{fmt(m.down)}</b></span>
          <span>平盘 <b>{fmt(m.flat)}</b></span>
          <span className="up">上涨 <b>{fmt(m.up)}</b></span>
        </div>
        <div className="split">
          {[m.down, m.flat, m.up].map((v, i) => v
            ? <span key={i} style={{flex: v, background: ['#21aa80', '#c0cbdc', '#ee6157'][i]}} />
            : null)}
        </div>
        <div className="histogram" aria-label="涨跌幅分布，单位为百分比">{bars}</div>
        <div className="metrics">
          <span>涨跌幅中位数 <b>{sign(m.median)}</b></span>
          <span>涨跌比 <b>{m.down ? (m.up / m.down).toFixed(2) : '—'}</b></span>
          <span title={m.turnover == null ? '部分成交记录金额缺失，不展示不完整总额' : undefined}>成交额 <b>{m.turnover == null ? '—' : fmt(Math.round(m.turnover / 1e8)) + ' 亿'}</b></span>
          {coverage && (
            <span id="turnoverCoverage" title="有成交股票中成交额有效家数 / 有成交的应有样本家数">成交额覆盖 <b>{fmt(coverage.valid)} / {fmt(coverage.total)}</b>{coverage.total > 0 ? '（' + pct(coverage.valid / coverage.total) + '）' : '（—）'}</span>
          )}
        </div>
      </>
    );
  }
  return (
    <section className="card distribution">
      <div className="heading">
        <h2>涨跌分布</h2>
        <span id="coverage">{m ? '有效 ' + fmt(m.total) + ' / ' + fmt(m.universe) + ' 只' : '暂无快照'}</span>
      </div>
      <div id="breadth">{body}</div>
    </section>
  );
}
