import {apiHeaders} from '../../lib/access.ts';
import {useEffect, useId, useRef, useState} from 'react';
import type {ReactNode} from 'react';
import {Icon} from '../Icon.tsx';
import {demoPools, poolKinds, poolLabels} from '../../shared/limit-pools.ts';
import type {LimitPoolPayload, PoolKind, PoolStock} from '../../shared/limit-pools.ts';
import {minuteTime, sign} from '../../lib/sentiment.ts';
import '../../styles/limit-pools.css';

interface Props {
  /** Business day of the limit-up statistics (YYYY-MM-DD, Shanghai). */
  date: string;
  /** When true, render clearly labelled local sample rows and never fetch. */
  demo: boolean;
  revision?: number;
}

type TabState =
  | {status: 'idle'}
  | {status: 'loading'}
  | {status: 'error'; message: string}
  | {status: 'ready'; payload: LimitPoolPayload};

type PoolState = Record<PoolKind, TabState>;

interface State {
  key: string;
  pools: PoolState;
}

interface RequestEntry {
  controller: AbortController;
  timer: ReturnType<typeof setTimeout>;
}

const idlePools = (): PoolState => ({
  up: {status: 'idle'},
  break: {status: 'idle'},
  down: {status: 'idle'}
});

function withTab(pools: PoolState, kind: PoolKind, next: TabState): PoolState {
  if (kind === 'up') return {...pools, up: next};
  if (kind === 'break') return {...pools, break: next};
  return {...pools, down: next};
}

function formatOpenCount(count: number | null): string {
  return count == null ? '—' : count + ' 次';
}

function money(value: number): string {
  if (value >= 1e8) return (value / 1e8).toFixed(2) + ' 亿';
  if (value >= 1e4) return (value / 1e4).toFixed(2) + ' 万';
  return Math.round(value) + ' 元';
}

function messageOf(error: unknown): string {
  const err = error as {name?: unknown; message?: unknown} | null;
  if (err?.name === 'TimeoutError') return '行情请求超时。';
  const message = typeof err?.message === 'string' ? err.message : '';
  return /^[一-鿿]/.test(message) ? message : '无法访问行情服务，请检查本地服务。';
}

function readPool(body: unknown, kind: PoolKind, date: string): LimitPoolPayload | null {
  if (!body || typeof body !== 'object') return null;
  const raw = body as Record<string, unknown>;
  if (!Array.isArray(raw.items)) return null;
  if (raw.kind !== kind || raw.date !== date || raw.total !== raw.items.length ||
      !Number.isSafeInteger(raw.timestamp)) return null;
  return body as LimitPoolPayload;
}

function StockCell({row}: {row: PoolStock}) {
  return (
    <td className="lp-stock">
      <b>{row.name}</b>
      <small>{row.thscode}</small>
    </td>
  );
}

function QuoteCells({row}: {row: PoolStock}) {
  const change = row.price_change_ratio_pct;
  return (
    <>
      <td>{row.last_price.toFixed(2)}</td>
      <td className={change > 0 ? 'up' : change < 0 ? 'down' : undefined}>{sign(change)}</td>
    </>
  );
}

function PoolTable({payload}: {payload: LimitPoolPayload}) {
  if (!payload.items.length)
    return <div className="lp-state" role="status">{payload.date} 暂无{poolLabels[payload.kind]}个股。</div>;

  if (payload.kind === 'up') {
    return (
      <div className="lp-scroll">
        <table className="lp-table lp-table-up" aria-label={payload.date + ' 涨停个股'}>
          <thead>
            <tr>
              <th scope="col">股票</th>
              <th scope="col">最新价</th>
              <th scope="col">涨跌幅</th>
              <th scope="col">封板时间</th>
              <th scope="col">连板</th>
              <th scope="col">封单额</th>
              <th scope="col">开板</th>
              <th scope="col">涨停原因</th>
            </tr>
          </thead>
          <tbody>
            {payload.items.map(row => (
              <tr key={row.thscode}>
                <StockCell row={row} />
                <QuoteCells row={row} />
                <td>{row.limit_up_time}</td>
                <td title={row.continue_day_cnt > 0 ? '连续涨停 ' + row.continue_day_cnt + ' 天' : undefined}>{row.continue_day_text}</td>
                <td>{money(row.seal_money)}</td>
                <td>{formatOpenCount(row.open_times)}</td>
                <td className="lp-reason" title={row.limit_up_reason || undefined}>{row.limit_up_reason || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  if (payload.kind === 'break') {
    return (
      <div className="lp-scroll">
        <table className="lp-table lp-table-break" aria-label={payload.date + ' 炸板个股'}>
          <thead>
            <tr>
              <th scope="col">股票</th>
              <th scope="col">最新价</th>
              <th scope="col">涨跌幅</th>
              <th scope="col">炸板次数</th>
              <th scope="col">成交额</th>
            </tr>
          </thead>
          <tbody>
            {payload.items.map(row => (
              <tr key={row.thscode}>
                <StockCell row={row} />
                <QuoteCells row={row} />
                <td>{formatOpenCount(row.open_times)}</td>
                <td>{money(row.turnover)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="lp-scroll">
      <table className="lp-table lp-table-down" aria-label={payload.date + ' 跌停个股'}>
        <thead>
          <tr>
            <th scope="col">股票</th>
            <th scope="col">最新价</th>
            <th scope="col">涨跌幅</th>
            <th scope="col">首次跌停</th>
            <th scope="col">最后跌停</th>
          </tr>
        </thead>
        <tbody>
          {payload.items.map(row => (
            <tr key={row.thscode}>
              <StockCell row={row} />
              <QuoteCells row={row} />
              <td>{row.first_limit_time}</td>
              <td>{row.last_limit_time}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function LimitPools({date, demo, revision}: Props) {
  const baseId = useId();
  const bodyId = baseId + '-body';
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<PoolKind>('up');
  const key = (demo ? 'demo:' : 'live:') + date + ':' + (revision ?? '');
  const [state, setState] = useState<State>(() => ({key, pools: idlePools()}));
  const requests = useRef<Partial<Record<PoolKind, RequestEntry>>>({});

  // Discard the previous date/demo immediately so stale rows are never rendered.
  if (state.key !== key) setState({key, pools: idlePools()});
  const pools = state.key === key ? state.pools : idlePools();

  useEffect(() => {
    return () => {
      for (const kind of poolKinds) {
        const entry = requests.current[kind];
        if (!entry) continue;
        delete requests.current[kind];
        clearTimeout(entry.timer);
        entry.controller.abort();
      }
    };
  }, [key]);

  function abortKind(kind: PoolKind) {
    const entry = requests.current[kind];
    if (!entry) return;
    delete requests.current[kind];
    clearTimeout(entry.timer);
    entry.controller.abort();
  }

  function startLoad(kind: PoolKind) {
    abortKind(kind);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    requests.current[kind] = {controller, timer};
    const sourceKey = key;
    const sourceDate = date;

    setState(prev => prev.key === sourceKey
      ? {...prev, pools: withTab(prev.pools, kind, {status: 'loading'})}
      : prev);

    const apply = (next: TabState) => {
      if (requests.current[kind]?.controller !== controller) return;
      setState(prev => prev.key === sourceKey ? {...prev, pools: withTab(prev.pools, kind, next)} : prev);
    };

    void (async () => {
      try {
        const response = await fetch('/api/sentiment/pools?date=' + encodeURIComponent(sourceDate) + '&kind=' + kind, {
          method: 'POST', headers: apiHeaders(), signal: controller.signal
        });
        const body: unknown = await response.json().catch(() => null);
        if (requests.current[kind]?.controller !== controller) return;
        if (!response.ok) {
          const message = body && typeof body === 'object' ? (body as {error?: unknown}).error : null;
          throw Error(typeof message === 'string' && message ? message : '行情请求失败。');
        }
        const payload = readPool(body, kind, sourceDate);
        if (!payload) throw Error('行情数据格式异常。');
        apply({status: 'ready', payload});
      } catch (error) {
        if (requests.current[kind]?.controller !== controller) return;
        apply({status: 'error', message: controller.signal.aborted ? '行情请求超时。' : messageOf(error)});
      } finally {
        clearTimeout(timer);
        if (requests.current[kind]?.controller === controller) delete requests.current[kind];
      }
    })();
  }

  useEffect(() => {
    if (!open || demo || state.key !== key) return;
    if (state.pools[active].status !== 'idle') return;
    startLoad(active);
    // startLoad is intentionally used from the latest render; state changes stop the loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, demo, key, active, state]);

  function retry() {
    if (demo) return;
    setState(prev => prev.key !== key
      ? prev
      : {...prev, pools: withTab(prev.pools, active, {status: 'idle'})});
  }

  const samples = demo ? demoPools(date) : null;
  const tab = pools[active];
  const payload = samples ? samples[active] : tab.status === 'ready' ? tab.payload : null;
  const busy = !samples && (tab.status === 'idle' || tab.status === 'loading');
  const meta = samples
    ? '共 ' + samples[active].items.length + ' 只 · 示例'
    : tab.status === 'ready'
      ? '共 ' + tab.payload.items.length + ' 只'
      : tab.status === 'error' ? '加载失败' : '加载中';
  const headMeta = demo ? '示例数据 · 不请求行情' : date + (open ? ' · 点击收起' : ' · 点击展开');

  let content: ReactNode;
  if (payload) {
    content = <PoolTable payload={payload} />;
  } else if (tab.status === 'error') {
    content = (
      <div className="lp-state lp-error" role="alert">
        <p>{tab.message}</p>
        <button type="button" className="lp-retry" onClick={retry}>重试</button>
      </div>
    );
  } else {
    content = <div className="lp-state lp-loading" role="status">正在加载{poolLabels[active]}个股…</div>;
  }

  return (
    <section className="card lp-card" aria-label="涨跌停个股复盘">
      <div className="lp-heading">
        <button type="button" className="lp-toggle" aria-expanded={open} aria-controls={bodyId}
          onClick={() => setOpen(value => !value)}>
          <span className="lp-chevron" aria-hidden="true"><Icon name="down" /></span>
          <span className="lp-title">涨跌停个股复盘</span>
          <span className="lp-meta">{headMeta}</span>
        </button>
      </div>
      {open && (
        <div className="lp-body" id={bodyId}>
          {demo && <p className="lp-demo">示例数据 · 模拟个股，仅用于演示，不会请求行情接口。</p>}
          <div className="lp-toolbar">
            <div className="segments lp-tabs" role="tablist" aria-label="涨跌停类型">
              {poolKinds.map(kind => (
                <button key={kind} type="button" role="tab" id={baseId + '-tab-' + kind}
                  aria-selected={active === kind} aria-controls={baseId + '-panel'}
                  className={active === kind ? 'active' : ''}
                  onClick={() => setActive(kind)}>
                  {poolLabels[kind]}
                </button>
              ))}
            </div>
            <span className="lp-summary">{date} · {meta}</span>
          </div>
          <div className="lp-panel" id={baseId + '-panel'} role="tabpanel"
            aria-labelledby={baseId + '-tab-' + active} aria-busy={busy}>
            {content}
          </div>
          {!demo && (
            <p className="lp-note">同花顺涨跌停池 · 业务日 {date}{payload ? ' · 就绪 ' + minuteTime(payload.timestamp) : ''} · 缺失值以 — 显示</p>
          )}
        </div>
      )}
    </section>
  );
}
