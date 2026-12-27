import {useId, useState} from 'react';
import {Icon} from './Icon.tsx';
import {codeText} from '../lib/format.ts';
import type {RadarMetric, RadarPayload, SectorKind, SectorRow} from '../shared/radar.ts';
import '../styles/radar-table.css';

interface Props {
  data: RadarPayload;
  kind: SectorKind;
  metrics: Record<string, RadarMetric>;
  onSelect: (row: SectorRow) => void;
  selected: string | null;
}

type SortKey = 'name' | 'up' | 'broken' | 'sealRate' | 'peak' | 'excess' | 'delta';

interface Column {
  key: SortKey;
  label: string;
  title: string;
}

const PAGE_SIZE = 10;
const kindLabels: Record<SectorKind, string> = {industry: '行业', cn_concept: '概念'};
const columns: Column[] = [
  {key: 'name', label: '板块', title: '板块名称与代码'},
  {key: 'up', label: '涨停', title: '当日涨停家数'},
  {key: 'broken', label: '炸板', title: '当日炸板家数'},
  {key: 'sealRate', label: '封板率', title: '涨停 ÷（涨停 + 炸板）'},
  {key: 'peak', label: '最高板', title: '板块内个股最高连板数'},
  {key: 'excess', label: '5日超额', title: '近5个交易日相对基准的超额收益（百分点）'},
  {key: 'delta', label: '热度变化', title: '较上一交易日涨停家数增减'}
];

const finite = (value: number | null | undefined): number | null =>
  value != null && Number.isFinite(value) ? value : null;

const excessOf = (row: SectorRow, metrics: Record<string, RadarMetric>): number | null =>
  finite(metrics[row.code]?.excess);

function sortValue(row: SectorRow, key: SortKey, metrics: Record<string, RadarMetric>): number | null {
  if (key === 'up') return row.up.length;
  if (key === 'broken') return row.broken.length;
  if (key === 'sealRate') return finite(row.sealRate);
  if (key === 'peak') return finite(row.peak);
  if (key === 'excess') return excessOf(row, metrics);
  if (key === 'delta') return finite(row.delta);
  return null;
}

const tieBreak = (a: SectorRow, b: SectorRow): number =>
  b.up.length - a.up.length || b.broken.length - a.broken.length || a.code.localeCompare(b.code);

function compareRows(a: SectorRow, b: SectorRow, key: SortKey, descending: boolean,
  metrics: Record<string, RadarMetric>): number {
  if (key === 'name') {
    const diff = a.name.localeCompare(b.name, 'zh-CN') || a.code.localeCompare(b.code);
    return descending ? -diff : diff;
  }
  const av = sortValue(a, key, metrics);
  const bv = sortValue(b, key, metrics);
  if (av == null || bv == null) {
    if (av == null && bv == null) return tieBreak(a, b);
    return av == null ? 1 : -1;
  }
  return av === bv ? tieBreak(a, b) : descending ? bv - av : av - bv;
}

function barWidth(value: number, max: number): string {
  if (!value) return '0%';
  return Math.max(8, Math.min(1, value / max) * 100).toFixed(1) + '%';
}

function formatRate(rate: number | null): string {
  return rate == null ? '—' : (rate * 100).toFixed(1) + '%';
}

function formatExcess(value: number | null): string {
  return value == null ? '—' : (value > 0 ? '+' : '') + value.toFixed(2);
}

function formatDelta(value: number | null): string {
  return value == null ? '—' : (value > 0 ? '+' : '') + value;
}

interface RowProps {
  row: SectorRow;
  rank: number;
  excess: number | null;
  selected: boolean;
  maxUp: number;
  maxBroken: number;
  maxPeak: number;
  maxExcess: number;
  onSelect: (row: SectorRow) => void;
}

function BodyRow({row, rank, excess, selected, maxUp, maxBroken, maxPeak, maxExcess, onSelect}: RowProps) {
  const rate = finite(row.sealRate);
  const peak = finite(row.peak);
  const delta = finite(row.delta);
  const broken = row.broken.length;
  const isTopPeak = peak != null && peak >= 2 && peak === maxPeak;
  const excessClass = excess == null || excess === 0 ? '' : excess > 0 ? ' rt-pos' : ' rt-neg';
  const deltaClass = delta == null || delta === 0 ? '' : delta > 0 ? ' rt-pos' : ' rt-neg';

  return (
    <tr data-code={row.code} className={'rt-row' + (selected ? ' is-selected' : '')}
      aria-current={selected ? 'true' : undefined} onClick={() => onSelect(row)}>
      <td className="rt-sector">
        <span className={'rt-rank' + (rank <= 3 ? ' is-top' : '')} aria-hidden="true">
          {String(rank).padStart(2, '0')}
        </span>
        <button type="button" className="rt-name" title={'查看 ' + row.name + ' 详情'}>
          <b>{row.name}</b>
          <small>{codeText(row.code)}</small>
        </button>
      </td>
      <td className="rt-num">
        <span className="rt-value">{row.up.length}</span>
        <span className="rt-bar" aria-hidden="true">
          <i className="rt-bar-up" style={{width: barWidth(row.up.length, maxUp)}} />
        </span>
      </td>
      <td className="rt-num">
        <span className={'rt-value' + (broken ? '' : ' rt-zero')}>{broken}</span>
        <span className="rt-bar" aria-hidden="true">
          <i className="rt-bar-broken" style={{width: barWidth(broken, maxBroken)}} />
        </span>
      </td>
      <td className="rt-num">
        <span className={'rt-value' + (rate == null ? ' rt-none' : '')}>{formatRate(rate)}</span>
        <span className="rt-bar" aria-hidden="true">
          {rate != null && <i className="rt-bar-seal" style={{width: (Math.min(1, Math.max(0, rate)) * 100).toFixed(1) + '%'}} />}
        </span>
      </td>
      <td className="rt-num">
        {peak == null
          ? <span className="rt-value rt-none">—</span>
          : <span className={'rt-peak' + (isTopPeak ? ' is-top' : '')}>{peak}板</span>}
      </td>
      <td className={'rt-num' + excessClass}>
        <span className={'rt-value' + (excess == null ? ' rt-none' : '')}>{formatExcess(excess)}</span>
        <span className="rt-bar rt-dbar" aria-hidden="true">
          {excess != null && excess !== 0 && (
            <i className={excess > 0 ? 'rt-dbar-up' : 'rt-dbar-down'}
              style={{width: Math.max(8, Math.min(1, Math.abs(excess) / maxExcess) * 50).toFixed(1) + '%'}} />
          )}
        </span>
      </td>
      <td className={'rt-num' + deltaClass}>
        <span className={'rt-value' + (delta == null ? ' rt-none' : '')}>{formatDelta(delta)}</span>
      </td>
    </tr>
  );
}

/** Compact mainline ranking card for industry or concept sectors. */
export function RadarTable({data, kind, metrics, onSelect, selected}: Props) {
  const titleId = useId();
  const [scope, setScope] = useState<SectorKind>(kind);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('up');
  const [descending, setDescending] = useState(true);
  const [page, setPage] = useState(1);

  // Switching between industry and concept starts from a clean first page.
  if (scope !== kind) {
    setScope(kind);
    setQuery('');
    setPage(1);
  }

  const kindLabel = kindLabels[kind];
  const kindRows = data.rows.filter(row => row.kind === kind);
  const keyword = query.trim().toLowerCase();
  const filtered = keyword
    ? kindRows.filter(row => row.name.toLowerCase().includes(keyword) ||
        row.code.toLowerCase().includes(keyword) || codeText(row.code).toLowerCase().includes(keyword))
    : kindRows;
  const visible = [...filtered].sort((a, b) => compareRows(a, b, sort, descending, metrics));

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const start = (currentPage - 1) * PAGE_SIZE;
  const pageRows = visible.slice(start, start + PAGE_SIZE);

  const maxUp = kindRows.reduce((max, row) => Math.max(max, row.up.length), 1);
  const maxBroken = kindRows.reduce((max, row) => Math.max(max, row.broken.length), 1);
  const maxPeak = kindRows.reduce((max, row) => Math.max(max, finite(row.peak) ?? 0), 0);
  const maxExcess = kindRows.reduce((max, row) => {
    const value = excessOf(row, metrics);
    return value == null ? max : Math.max(max, Math.abs(value));
  }, 0);

  const poolCodes = new Set<string>();
  for (const stock of data.up) poolCodes.add(stock.thscode);
  for (const stock of data.broken) poolCodes.add(stock.thscode);
  const mappedCodes = new Set<string>();
  for (const row of kindRows) {
    for (const code of row.up) mappedCodes.add(code);
    for (const code of row.broken) mappedCodes.add(code);
  }
  let covered = 0;
  for (const code of poolCodes) if (mappedCodes.has(code)) covered++;
  const coverage = poolCodes.size ? covered / poolCodes.size : null;
  const unmatched = data.unmatched[kind] ?? 0;
  const pendingMetrics = kindRows.filter(row => excessOf(row, metrics) == null).length;

  const summaryText = keyword
    ? `匹配 ${visible.length} / ${kindRows.length} 个${kindLabel}板块`
    : `共 ${kindRows.length} 个${kindLabel}板块`;
  const rangeText = `第 ${start + 1}–${Math.min(start + PAGE_SIZE, visible.length)} 条 / 共 ${visible.length} 个板块`;

  const noteScope = `仅统计当日有涨停或炸板个股的${kindLabel}板块。一只个股可同时归属多个板块，板块家数不宜直接加总。`;
  const noteCoverage = coverage == null
    ? `当前涨停与炸板池暂无个股，未匹配 ${unmatched} 只。`
    : `当前涨停与炸板池共 ${poolCodes.size} 只，已有 ${covered} 只归入${kindLabel}板块` +
      `（覆盖率 ${(coverage * 100).toFixed(1)}%），未匹配 ${unmatched} 只。`;
  const noteMetric = '5日超额以沪深300为基准，单位为百分点。缺少数据的板块显示 —' +
    (pendingMetrics > 0 ? `（当前 ${pendingMetrics} 个）` : '') + '。点击板块按需加载日线。';

  function changeQuery(value: string) {
    setQuery(value);
    setPage(1);
  }

  function resetSearch() {
    setQuery('');
    setPage(1);
  }

  function changeSort(key: SortKey) {
    if (sort === key) {
      setDescending(value => !value);
    } else {
      setSort(key);
      setDescending(key !== 'name');
    }
    setPage(1);
  }

  function ariaSort(key: SortKey): 'ascending' | 'descending' | 'none' {
    return sort === key ? (descending ? 'descending' : 'ascending') : 'none';
  }

  return (
    <section className="card rt-card" aria-labelledby={titleId}>
      <div className="rt-head">
        <div className="rt-heading">
          <span className="rt-mark" aria-hidden="true"><Icon name="activity" /></span>
          <h2 id={titleId}>市场主线榜单</h2>
          <span className="rt-kind">{kindLabel}</span>
        </div>
        <span className="rt-date">
          {data.date}{data.previous ? ' · 对比 ' + data.previous : ' · 无上一交易日对比'}
        </span>
      </div>

      <div className="rt-toolbar">
        <div className="rt-search">
          <Icon name="search" />
          <input type="search" value={query} placeholder="搜索板块名称或代码" aria-label="搜索板块名称或代码"
            onChange={event => changeQuery(event.target.value)} />
          {query && (
            <button type="button" className="rt-clear" aria-label="清除搜索" title="清除搜索" onClick={resetSearch}>
              <Icon name="close" />
            </button>
          )}
        </div>
        <span className="rt-summary" role="status">{summaryText}</span>
      </div>

      <div className="rt-scroll" role="region" aria-label="主线榜单表格，可横向滚动" tabIndex={0}>
        <table className="rt-table" aria-label={`${data.date} ${kindLabel}板块主线榜单`}>
          <thead>
            <tr>
              {columns.map(column => (
                <th key={column.key} scope="col" aria-sort={ariaSort(column.key)} title={column.title}>
                  <button type="button" className={'rt-sort' + (sort === column.key ? ' is-active' : '')}
                    title={column.title + '，点击排序'} onClick={() => changeSort(column.key)}>
                    {column.label}
                    <span className="rt-arrow" aria-hidden="true">
                      {sort === column.key ? (descending ? '↓' : '↑') : '↕'}
                    </span>
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageRows.length ? pageRows.map((row, index) => (
              <BodyRow key={row.code} row={row} rank={start + index + 1} excess={excessOf(row, metrics)}
                selected={selected === row.code} maxUp={maxUp} maxBroken={maxBroken}
                maxPeak={maxPeak} maxExcess={maxExcess} onSelect={onSelect} />
            )) : (
              <tr>
                <td colSpan={columns.length} className="rt-empty-cell">
                  <div className="rt-empty" role="status">
                    <p>{kindRows.length
                      ? `没有匹配“${query.trim()}”的${kindLabel}板块。`
                      : `当日暂无有涨停或炸板的${kindLabel}板块。`}</p>
                    {kindRows.length > 0 && query && (
                      <button type="button" className="rt-reset" onClick={resetSearch}>清除搜索条件</button>
                    )}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {visible.length > 0 && (
        <div className="rt-foot">
          <span className="rt-range">{rangeText}</span>
          <div className="rt-pager" role="group" aria-label="榜单分页">
            <button type="button" aria-label="上一页" title="上一页" disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}><Icon name="left" /></button>
            <span className="rt-page" aria-live="polite">{currentPage} / {pageCount}</span>
            <button type="button" aria-label="下一页" title="下一页" disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}><Icon name="right" /></button>
          </div>
        </div>
      )}

      <div className="rt-notes">
        <p>{noteScope}</p>
        <p>{noteCoverage}</p>
        <p>{noteMetric}</p>
      </div>
    </section>
  );
}
