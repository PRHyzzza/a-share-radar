import {useId, useState} from 'react';
import {usePanel} from './usePanel.ts';
import type {ReactNode} from 'react';
import {Icon} from '../Icon.tsx';
import {
  demoLadder, ladderPromotions, ladderTierOf, ladderTiers, parseLadderPayload
} from '../../shared/ladder.ts';
import type {
  LadderDay, LadderPayload, LadderStock, LadderTierKey
} from '../../shared/ladder.ts';
import {minuteTime, pct} from '../../lib/sentiment.ts';
import '../../styles/board-ladder.css';

interface Props {
  /** When true, render clearly labelled local sample rows and never fetch. */
  demo: boolean;
  revision?: number;
}

interface Selection {
  date: string;
  tier: LadderTierKey | null;
}

interface DaySummary {
  max: number | null;
  top: LadderStock[];
  promoted: number;
  broken: number;
  unknown: number;
  tiers: Record<LadderTierKey, LadderStock[]>;
}

const weekdayNames = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function weekdayOf(date: string): string {
  const ms = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(ms) ? weekdayNames[new Date(ms).getUTCDay()] : '';
}

function sortStocks(stocks: readonly LadderStock[]): LadderStock[] {
  return [...stocks].sort((a, b) => b.level - a.level || a.code.localeCompare(b.code));
}

function statusLabel(next: boolean | null): string {
  return next === true ? '晋级' : next === false ? '断板' : '—';
}

function statusTitle(next: boolean | null): string {
  return next === true ? '次日继续封板' : next === false ? '次日断板' : '未知（未确认）';
}

function statusClass(next: boolean | null): string {
  return next === true ? 'is-next' : next === false ? 'is-broken' : 'is-unknown';
}

function summarizeDay(day: LadderDay): DaySummary {
  const tiers = {} as Record<LadderTierKey, LadderStock[]>;
  for (const tier of ladderTiers) tiers[tier.key] = [];

  let max: number | null = null;
  let promoted = 0, broken = 0, unknown = 0;
  for (const stock of day.stocks) {
    const tier = ladderTierOf(stock.level);
    if (tier) tiers[tier].push(stock);
    if (max === null || stock.level > max) max = stock.level;
    if (stock.next === true) promoted++;
    else if (stock.next === false) broken++;
    else unknown++;
  }
  for (const tier of ladderTiers) tiers[tier.key] = sortStocks(tiers[tier.key]);

  return {
    max,
    top: max === null ? [] : sortStocks(day.stocks.filter(stock => stock.level === max)),
    promoted, broken, unknown, tiers
  };
}

function StatusBadge({next}: {next: boolean | null}) {
  return (
    <span className={'bl-status ' + statusClass(next)} title={statusTitle(next)}>
      {statusLabel(next)}
    </span>
  );
}

const maxPreviewStocks = 3;

function StockPills({stocks, showLevel}: {stocks: LadderStock[]; showLevel?: boolean}) {
  return (
    <>
      {stocks.slice(0, maxPreviewStocks).map(stock => (
        <span key={stock.code} className="bl-pill"
          title={stock.code + ' · ' + stock.level + '板 · ' + statusTitle(stock.next)}>
          {showLevel && <em className="bl-level">{stock.level}板</em>}
          <b>{stock.name}</b>
          <i className={'bl-pill-state ' + statusClass(stock.next)}>{statusLabel(stock.next)}</i>
        </span>
      ))}
      {stocks.length > maxPreviewStocks && (
        <span className="bl-more">另 {stocks.length - maxPreviewStocks} 只</span>
      )}
    </>
  );
}

function LadderView({payload, demo}: {payload: LadderPayload; demo: boolean}) {
  const baseId = useId();
  const rateId = baseId + '-rates';
  const detailId = baseId + '-detail';
  const [selected, setSelected] = useState<Selection | null>(null);

  const days = payload.days;
  const summaries = days.map(summarizeDay);
  const promotions = ladderPromotions(days);
  const total = days.reduce((sum, day) => sum + day.stocks.length, 0);

  const selectedDate = selected?.date ?? null;
  const selectedTierKey = selected?.tier ?? null;
  const detailIndex = selectedDate ? days.findIndex(day => day.date === selectedDate) : -1;
  const detailDay = detailIndex >= 0 ? days[detailIndex] : null;
  const detailTier = selectedTierKey ? ladderTiers.find(tier => tier.key === selectedTierKey) ?? null : null;
  const detailStocks = detailDay
    ? (selectedTierKey ? summaries[detailIndex].tiers[selectedTierKey] : sortStocks(detailDay.stocks))
    : [];
  const detailTitle = detailDay
    ? detailDay.date + ' · ' + (detailTier ? detailTier.label + ' · 全部 ' : '当日全部 · ') + detailStocks.length + ' 只'
    : '';

  const note = '统计近 30 个交易日的 2 板及以上个股，按实际连板数分档，7 板及以上合并。' +
    '次日续封计为晋级，未续封计为断板。晋级率 = 晋级 ÷（晋级 + 断板）。结果未知的记录不计入分母。' +
    (demo ? ' 示例数据为本地模拟。' : ' 数据就绪 ' + minuteTime(payload.timestamp) + '。');

  function toggleTier(date: string, tier: LadderTierKey) {
    setSelected(prev => prev && prev.date === date && prev.tier === tier ? null : {date, tier});
  }

  function toggleDay(date: string) {
    setSelected(prev => prev && prev.date === date && prev.tier === null ? null : {date, tier: null});
  }

  if (!days.length) {
    return (
      <>
        <div className="bl-state" role="status">近30个交易日暂无连板股票。</div>
        <p className="bl-note">{note}</p>
      </>
    );
  }

  const firstDate = days[0].date;
  const lastDate = days[days.length - 1].date;
  const range = days.length > 1 ? lastDate + ' 至 ' + firstDate : firstDate;

  return (
    <>
      <div className="bl-toolbar">
        <span className="bl-summary">{range} · {days.length} 个交易日 · 共 {total} 条连板记录</span>
        <div className="bl-legend" aria-label="状态图例">
          <span><i className="bl-key is-next" aria-hidden="true" />晋级</span>
          <span><i className="bl-key is-broken" aria-hidden="true" />断板</span>
          <span><i className="bl-key is-unknown" aria-hidden="true" />— 未知</span>
        </div>
      </div>

      <div className="bl-matrix-wrap" role="region" aria-label="30日连板天梯矩阵，可横向滚动" tabIndex={0}>
        <table className="bl-matrix" aria-label="近30个交易日连板天梯，最新交易日在左">
          <thead>
            <tr>
              <th scope="col" className="bl-corner">档位</th>
              {days.map((day, index) => {
                const selectedDay = selectedDate === day.date && selectedTierKey === null;
                return (
                  <th key={day.date} scope="col"
                    className={'bl-day' + (index === 0 ? ' is-latest' : '') + (selectedDay ? ' is-selected' : '')}>
                    <button type="button" className="bl-day-btn" aria-pressed={selectedDay}
                      title={'查看 ' + day.date + ' 当日全部连板股'}
                      onClick={() => toggleDay(day.date)}>
                      <b>{day.date}</b>
                      <small>{index === 0 ? '最新 · ' : ''}{weekdayOf(day.date)} · {day.stocks.length}只</small>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            <tr className="bl-max-row">
              <th scope="row">最高板</th>
              {days.map((day, index) => {
                const summary = summaries[index];
                const selectedDay = selectedDate === day.date && selectedTierKey === null;
                return (
                  <td key={day.date} className={'bl-cell' + (selectedDay ? ' bl-selected' : '')}>
                    {summary.max === null ? <span className="bl-none">—</span> : (
                      <button type="button" className="bl-max-btn" aria-pressed={selectedDay}
                        title={'查看 ' + day.date + ' 当日全部连板股'}
                        onClick={() => toggleDay(day.date)}>
                        <span className="bl-max-level">{summary.max}板</span>
                        <span className="bl-pills"><StockPills stocks={summary.top} /></span>
                      </button>
                    )}
                  </td>
                );
              })}
            </tr>

            {ladderTiers.map(tier => (
              <tr key={tier.key}>
                <th scope="row">{tier.label}</th>
                {days.map((day, index) => {
                  const stocks = summaries[index].tiers[tier.key];
                  const selectedCell = selectedDate === day.date && selectedTierKey === tier.key;
                  return (
                    <td key={day.date} className={'bl-cell' + (selectedCell ? ' bl-selected' : '')}>
                      {stocks.length ? (
                        <button type="button" className="bl-cell-btn" aria-pressed={selectedCell}
                          title={'查看 ' + day.date + ' ' + tier.label + ' 全部 ' + stocks.length + ' 只股票'}
                          onClick={() => toggleTier(day.date, tier.key)}>
                          <span className="bl-cell-count">{stocks.length}只 · 查看全部</span>
                          <span className="bl-pills">
                            <StockPills stocks={stocks} showLevel={tier.key === 'seven_over'} />
                          </span>
                        </button>
                      ) : <span className="bl-none">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}

            <tr className="bl-track-row">
              <th scope="row" title="当日连板股次日继续封板（结果已知）">晋级</th>
              {days.map((day, index) => (
                <td key={day.date} className="bl-count is-next">
                  {day.stocks.length > summaries[index].unknown ? summaries[index].promoted : '—'}
                </td>
              ))}
            </tr>
            <tr className="bl-track-row">
              <th scope="row" title="当日连板股次日未继续封板（结果已知）">断板</th>
              {days.map((day, index) => (
                <td key={day.date} className="bl-count is-broken">
                  {day.stocks.length > summaries[index].unknown ? summaries[index].broken : '—'}
                </td>
              ))}
            </tr>
            <tr className="bl-track-row">
              <th scope="row" title="次日封板状态为空，不计入晋级率分母">未知</th>
              {days.map((day, index) => (
                <td key={day.date} className="bl-count is-unknown">
                  {day.stocks.length ? summaries[index].unknown : '—'}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>

      {detailDay && (
        <div className="bl-detail" id={detailId} role="region" aria-label={detailTitle}>
          <div className="bl-detail-head">
            <h3>{detailTitle}</h3>
            <button type="button" className="bl-close" onClick={() => setSelected(null)}>
              <Icon name="close" />收起
            </button>
          </div>
          {detailStocks.length ? (
            <div className="bl-detail-scroll">
              <table className="bl-detail-table" aria-label={detailTitle + ' 股票明细'}>
                <thead>
                  <tr>
                    <th scope="col">股票</th>
                    <th scope="col">代码</th>
                    <th scope="col">实际板数</th>
                    <th scope="col">次日状态</th>
                  </tr>
                </thead>
                <tbody>
                  {detailStocks.map(stock => (
                    <tr key={stock.code}>
                      <td><b>{stock.name}</b></td>
                      <td className="bl-code">{stock.code}</td>
                      <td>{stock.level}板</td>
                      <td><StatusBadge next={stock.next} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="bl-detail-empty">当日暂无连板股票。</p>}
        </div>
      )}

      <section className="bl-rates" aria-labelledby={rateId}>
        <div className="bl-section-head">
          <h3 id={rateId}>晋级率与有效样本</h3>
          <span>近 {days.length} 个交易日合计 · 未知不计入分母</span>
        </div>
        <div className="bl-rates-wrap" role="region" aria-label="晋级率明细，可横向滚动" tabIndex={0}>
          <table className="bl-rates-table" aria-label="各档晋级率与有效样本数">
            <thead>
              <tr>
                <th scope="col">晋级路径</th>
                <th scope="col">晋级</th>
                <th scope="col">断板</th>
                <th scope="col">未知</th>
                <th scope="col">有效样本数</th>
                <th scope="col">晋级率</th>
              </tr>
            </thead>
            <tbody>
              {promotions.map(row => (
                <tr key={row.tier}>
                  <th scope="row">{row.promotion}</th>
                  <td>{row.promoted}</td>
                  <td>{row.broken}</td>
                  <td className="bl-muted">{row.unknown}</td>
                  <td>{row.sample}</td>
                  <td className="bl-rate">{pct(row.rate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="bl-note">{note}</p>
      </section>
    </>
  );
}

/**
 * Collapsible 30-day consecutive limit-up ladder for the sentiment page.
 * Collapsed by default; live data is requested only after expanding.
 */
export function BoardLadder({demo, revision}: Props) {
  const baseId = useId();
  const bodyId = baseId + '-body';
  const [open, setOpen] = useState(false);
  const {key, load, retry} = usePanel(open, demo, '/api/sentiment/ladder', revision, parseLadderPayload);
  const payload = open
    ? demo ? demoLadder() : load.status === 'ready' ? load.payload : null
    : null;
  const busy = !demo && payload === null && load.status === 'loading';
  const headMeta = demo ? '示例数据 · 不请求行情' : '近30个交易日 · ' + (open ? '点击收起' : '点击展开');

  let content: ReactNode;
  if (payload) {
    content = <LadderView key={key} payload={payload} demo={demo} />;
  } else if (load.status === 'error') {
    content = (
      <div className="bl-state bl-error" role="alert">
        <p>{load.message}</p>
        <button type="button" className="bl-retry" onClick={retry}>重试</button>
      </div>
    );
  } else {
    content = <div className="bl-state bl-loading" role="status">正在加载近30日连板天梯…</div>;
  }

  return (
    <section className="card bl-card" aria-label="30日连板天梯">
      <div className="bl-heading">
        <button type="button" className="bl-toggle" aria-expanded={open} aria-controls={bodyId}
          onClick={() => setOpen(value => !value)}>
          <span className="bl-chevron" aria-hidden="true"><Icon name="down" /></span>
          <span className="bl-title">30日连板天梯</span>
          <span className="bl-meta">{headMeta}</span>
        </button>
      </div>
      {open && (
        <div className="bl-body" id={bodyId}>
          {demo && <p className="bl-demo">示例数据 · 模拟30个交易日连板天梯，仅用于演示，不会请求行情接口。</p>}
          <div className="bl-panel" aria-busy={busy}>{content}</div>
        </div>
      )}
    </section>
  );
}
