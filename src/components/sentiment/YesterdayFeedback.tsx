import {useId, useState} from 'react';
import {usePanel} from './usePanel.ts';
import type {ReactNode} from 'react';
import {Icon} from '../Icon.tsx';
import {aggregateFeedback, demoFeedback, feedbackGroups, feedbackLabels, readFeedback} from '../../shared/feedback.ts';
import type {FeedbackGroup, FeedbackPayload, FeedbackStats, FeedbackStock} from '../../shared/feedback.ts';
import {minuteTime} from '../../lib/sentiment.ts';
import '../../styles/yesterday-feedback.css';

interface Props {
  /** Feedback trading day (YYYY-MM-DD, Shanghai). */
  date: string;
  /** When true, render clearly labelled local sample rows and never fetch. */
  demo: boolean;
  revision?: number;
}

type MetricFormat = 'signed' | 'ratio' | 'count';

const metricDefs: readonly {key: keyof FeedbackStats; label: string; format: MetricFormat}[] = [
  {key: 'sealedAvg', label: '昨涨停股今日平均涨幅', format: 'signed'},
  {key: 'sealedAuction', label: '昨涨停股今日竞价均值', format: 'signed'},
  {key: 'brokenAvg', label: '昨炸板股今日平均涨幅', format: 'signed'},
  {key: 'continuationUp', label: '昨日连板股今日上涨比例', format: 'ratio'},
  {key: 'failedAvg', label: '昨断板股今日平均涨幅', format: 'signed'},
  {key: 'sealedDown', label: '昨涨停今日跌停数', format: 'count'}
];

function toneOf(value: number | null): 'up' | 'down' | undefined {
  if (value == null || value === 0) return undefined;
  return value > 0 ? 'up' : 'down';
}

function signedPct(value: number | null): string {
  if (value == null) return '—';
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0) return '0.00%';
  return (rounded > 0 ? '+' : '') + rounded.toFixed(2) + '%';
}

function formatMetric(value: number | null, format: MetricFormat): string {
  if (value == null) return '—';
  if (format === 'signed') return signedPct(value);
  if (format === 'ratio') return (value * 100).toFixed(1) + '%';
  return value + ' 家';
}

function metricTone(value: number | null, format: MetricFormat): 'up' | 'down' | undefined {
  if (value == null || format === 'ratio') return undefined;
  if (format === 'count') return value > 0 ? 'down' : undefined;
  return toneOf(value);
}

function streakText(streak: number | null): string {
  if (streak == null) return '—';
  if (streak === 0) return '未涨停';
  if (streak === 1) return '首板';
  return streak + ' 连板';
}

function Metrics({stats}: {stats: FeedbackStats}) {
  return (
    <div className="yf-metrics">
      {metricDefs.map(({key, label, format}) => {
        const metric = stats[key];
        return (
          <div className="yf-stat" key={key} data-metric={key}>
            <span>{label}</span>
            <b className={metricTone(metric.value, format)}>{formatMetric(metric.value, format)}</b>
            <em>有效样本 {metric.valid}/{metric.total}{metric.available ? '' : ' · 整组不可用'}</em>
          </div>
        );
      })}
    </div>
  );
}

function StockRow({row, sealed}: {row: FeedbackStock; sealed: boolean}) {
  return (
    <tr>
      <td className="yf-stock">
        <b>{row.name}</b>
        <small>{row.code}</small>
      </td>
      <td className={toneOf(row.change)}>{signedPct(row.change)}</td>
      {sealed && <td className={toneOf(row.auction)}>{signedPct(row.auction)}</td>}
      <td className={row.down === true ? 'down' : undefined}>
        {row.down === null ? '—' : row.down ? '是' : '否'}
      </td>
      {sealed && <td>{streakText(row.streak)}</td>}
    </tr>
  );
}

function GroupTable({payload, group}: {payload: FeedbackPayload; group: FeedbackGroup}) {
  const rows = payload[group];
  const label = feedbackLabels[group];
  if (rows === null)
    return <div className="yf-state yf-unavailable" role="status">{payload.date} {label}整组不可用，缺失值不做填充。</div>;
  if (!rows.length)
    return <div className="yf-state" role="status">{payload.date} 无{label}个股样本。</div>;
  return (
    <div className="yf-scroll">
      <table className="yf-table" aria-label={payload.date + ' ' + label + '个股明细'}>
        <thead>
          <tr>
            <th scope="col">股票</th>
            <th scope="col">今日涨跌幅</th>
            {group === 'sealed' && <th scope="col">今日竞价</th>}
            <th scope="col">今日跌停</th>
            {group === 'sealed' && <th scope="col">昨日连板</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map(row => <StockRow key={row.code} row={row} sealed={group === 'sealed'} />)}
        </tbody>
      </table>
    </div>
  );
}

export function YesterdayFeedback({date, demo, revision}: Props) {
  const baseId = useId();
  const bodyId = baseId + '-body';
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<FeedbackGroup>('sealed');
  const {load, retry} = usePanel(open, demo, '/api/sentiment/feedback', revision, readFeedback, date);
  const samples = demo && open ? demoFeedback(date) : null;
  const payload = samples ?? (load.status === 'ready' ? load.payload : null);
  const busy = !samples && load.status === 'loading';
  const stats = payload ? aggregateFeedback(payload) : null;
  const rows = payload ? payload[active] : null;
  const previous = payload?.previous || '—';
  const summary = payload
    ? payload.date + ' · 上一交易日 ' + previous + ' · ' +
      (rows === null ? '整组不可用' : '共 ' + rows.length + ' 只')
    : date + (load.status === 'error' ? ' · 加载失败' : ' · 加载中');
  const headMeta = demo ? '示例数据 · 不请求行情' : date + (open ? ' · 点击收起' : ' · 点击展开');
  const readyText = payload && payload.timestamp > 0 ? minuteTime(payload.timestamp) : '—';

  let content: ReactNode;
  if (payload && stats) {
    content = (
      <>
        {payload.warnings.length > 0 && (
          <div className="yf-warnings" role="status">
            {payload.warnings.map((warning, i) => <p key={i}>{warning}</p>)}
          </div>
        )}
        <Metrics stats={stats} />
        <GroupTable payload={payload} group={active} />
        <p className="yf-note">
          {demo ? '示例数据 · ' : ''}反馈日 {payload.date}（对比 {previous}）· 就绪 {readyText} · 缺失值以 — 显示
          <br/>昨断板指前两个交易日已有至少两连板、上一交易日未续封的股票。均值按有效个股等权计算。
        </p>
      </>
    );
  } else if (load.status === 'error' && !samples) {
    content = (
      <div className="yf-state yf-error" role="alert">
        <p>{load.message}</p>
        <button type="button" className="yf-retry" onClick={retry}>重试</button>
      </div>
    );
  } else {
    content = <div className="yf-state yf-loading" role="status">正在加载昨日涨停今日反馈…</div>;
  }

  return (
    <section className="card yf-card" aria-label="昨日涨停今日反馈">
      <div className="yf-heading">
        <button type="button" className="yf-toggle" aria-expanded={open} aria-controls={bodyId}
          onClick={() => setOpen(value => !value)}>
          <span className="yf-chevron" aria-hidden="true"><Icon name="down" /></span>
          <span className="yf-title">昨日涨停今日反馈</span>
          <span className="yf-meta">{headMeta}</span>
        </button>
      </div>
      {open && (
        <div className="yf-body" id={bodyId}>
          {demo && <p className="yf-demo">示例数据 · 模拟个股，仅用于演示，不会请求行情接口。</p>}
          <div className="yf-toolbar">
            <div className="segments yf-tabs" role="tablist" aria-label="昨日涨停分组">
              {feedbackGroups.map(group => (
                <button key={group} type="button" role="tab" id={baseId + '-tab-' + group}
                  aria-selected={active === group} aria-controls={baseId + '-panel'}
                  className={active === group ? 'active' : ''}
                  onClick={() => setActive(group)}>
                  {feedbackLabels[group]}
                </button>
              ))}
            </div>
            <span className="yf-summary">{summary}</span>
          </div>
          <div className="yf-panel" id={baseId + '-panel'} role="tabpanel"
            aria-labelledby={baseId + '-tab-' + active} aria-busy={busy}>
            {content}
          </div>
        </div>
      )}
    </section>
  );
}
