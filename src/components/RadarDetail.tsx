import type {RadarMetric, RadarPayload, SectorRef} from '../shared/radar.ts';

const pct = (n?: number | null) => n == null ? '—' : (n > 0 ? '+' : '') + n.toFixed(2) + '%';

interface DetailProps {
  data: RadarPayload;
  sector: SectorRef;
  metric?: RadarMetric;
  pending: boolean;
  error?: string;
  retry: () => void;
  live: boolean;
}

export function RadarDetail({data, sector, metric, pending, error, retry, live}: DetailProps) {
  const row = data.rows.find(r => r.code === sector.code && r.kind === sector.kind);
  const up = data.up.filter(s => row?.up.includes(s.thscode)).sort((a, b) => b.continue_day_cnt - a.continue_day_cnt);
  const broken = data.broken.filter(s => row?.broken.includes(s.thscode));
  const levels = [...new Set(up.map(s => s.continue_day_cnt).filter(n => n > 0))];
  return <>
    <p>{sector.code.slice(2)}.TI · {live ? '同花顺' : '示例'} · {data.date}</p>
    <div className="radar-metric">
      <span>轮动象限<b>{metric?.quadrant ?? '—'}</b></span>
      <span>5日超额<b>{pct(metric?.excess)}</b></span>
      <span>5日成交额变化<b>{pct(metric?.amountChange)}</b></span>
    </div>
    <small>{pending ? '正在读取指数日线…' : '日线截至 ' + (data.dailyDate ?? '—') + ' · 基准为沪深300'}</small>
    {error && <p role="alert">{error} <button className="radar-link" onClick={retry}>重试</button></p>}
    {live && data.dailyDate && sector.kind === 'industry' &&
      <p><a className="radar-link" href={'./index.html?industry=' + sector.code + '&date=' + data.dailyDate}>在行业轮动中查看 ↗</a></p>}
    {!row ? <p>当前涨停、炸板池均未匹配到该板块。</p> : <>
      <h3>涨停 · {up.length} 只</h3>
      {levels.length > 0 && <p>{levels.map(n => (n === 1 ? '首板' : n + ' 板') + ' × ' +
        up.filter(s => s.continue_day_cnt === n).length).join('　')}</p>}
      {up.map(s => <div className="radar-stock" key={s.thscode}>
        <span><strong>{s.name}</strong> <small>{s.thscode}</small></span>
        <span>{s.continue_day_cnt > 0 ? s.continue_day_cnt + ' 板' : '—'} · {s.limit_up_time}</span>
        {s.limit_up_reason && <small>{s.limit_up_reason}</small>}
      </div>)}
      <h3>炸板 · {broken.length} 只</h3>
      {broken.map(s => <div className="radar-stock" key={s.thscode}>
        <span><strong>{s.name}</strong> <small>{s.thscode}</small></span>
        <span>{pct(s.price_change_ratio_pct)} · 炸板 {s.open_times == null ? '—' : s.open_times + ' 次'}</span>
      </div>)}
    </>}
  </>;
}
