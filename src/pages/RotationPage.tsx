import {apiHeaders, browserKey} from '../lib/access.ts';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {ChangeEvent} from 'react';
import * as Rotation from '../shared/rotation.ts';
import {createDemoMarket} from '../shared/demo.ts';
import type {MarketData, SortKey, SourceKey, Span} from '../shared/types.ts';
import {IndustryMembers} from '../components/rotation/IndustryMembers.tsx';
import {TopBar} from '../components/TopBar.tsx';
import {Icon} from '../components/Icon.tsx';
import {Modal} from '../components/Modal.tsx';
import {paletteStyle} from '../components/Chip.tsx';
import {QuadrantChart} from '../components/rotation/QuadrantChart.tsx';
import {TrackingPanel} from '../components/rotation/TrackingPanel.tsx';
import type {TrackView} from '../components/rotation/TrackingPanel.tsx';
import {IndexTiles} from '../components/rotation/IndexTiles.tsx';
import {TableView} from '../components/rotation/TableView.tsx';
import {DetailContent, HelpContent, SourceModalContent} from '../components/rotation/modals.tsx';
import {codeText, previousLabel, sourceLabels} from '../lib/format.ts';
import {visibleRows} from '../lib/rows.ts';
import type {RowScope} from '../lib/rows.ts';
import {downloadDemoCsv, downloadDetailCsv, exportPng} from '../lib/export.ts';

const cacheKey = 'jianwei.local.daily.2';
const poolKey = (key: SourceKey) => cacheKey + (key === 'industry' ? '.industry' : '.etf');
const stateKey = 'jianwei.rotation.state.1';
const spans: Span[] = [5, 10, 20];
const cachedSources: SourceKey[] = ['csv', 'fuyao', 'tencent', 'industry'];

type ModalState = null | {kind: 'help'} | {kind: 'detail'; code: string; archiveOnly?: boolean} | {kind: 'source'};
type Pool = 'etf' | 'industry';
type SavedView = 'chart' | 'rows';

interface StoredCache {
  data: MarketData;
  key: SourceKey;
}

interface SavedState {
  pool?: Pool;
  date?: string;
  base?: string;
  span?: number;
  q?: number | null;
  list?: TrackView;
  view?: SavedView;
  scope?: RowScope;
}

function readCache(pool?: SourceKey): StoredCache | null {
  try {
    const active = pool ?? (localStorage.getItem(browserKey(cacheKey)) as SourceKey | null) ?? 'fuyao';
    if (!active || !cachedSources.includes(active)) return null;
    const raw = localStorage.getItem(browserKey(poolKey(active)));
    const legacy = !raw && active !== 'industry' ? localStorage.getItem(browserKey('jianwei.local.daily.1')) : null;
    const stored = JSON.parse(raw ?? legacy ?? 'null') as StoredCache | null;
    if (stored && cachedSources.includes(stored.key)) {
      const {dates, prices, sectorNames} = stored.data;
      if (poolKey(stored.key) !== poolKey(active) || !!sectorNames !== (stored.key === 'industry')) return null;
      if (!Array.isArray(dates) || dates.length < 41 || dates.length > 500 ||
          !dates.every((d, i) => Rotation.validDate(d) && (!i || d > dates[i-1]))) return null;
      if (sectorNames && Object.entries(sectorNames).some(([c,n]) => !/^ti\d{6}$/.test(c) || typeof n !== 'string')) return null;
      if (!prices[Rotation.baseCode] || !Object.keys(sectorNames ?? Rotation.sectors).some(c => prices[c])) return null;
      if (!Object.values(prices).every(p => Array.isArray(p) && p.length === dates.length &&
          p.every(v => v === null || (Number.isFinite(v) && v > 0)))) return null;
      if (legacy) stored.data.calendarVerified = false;
      const amounts = stored.data.turnovers;
      if (amounts && !Object.values(amounts).every(list => Array.isArray(list) && list.length === dates.length &&
          list.every(v => v === null || (Number.isFinite(v) && v >= 0)))) delete stored.data.turnovers;
      return stored;
    }
  } catch { /* ignore a broken or unavailable cache */ }
  return null;
}

function loadInitial(): {data: MarketData; source: SourceKey} {
  const cached = readCache();
  return cached ? {data: cached.data, source: cached.key} : {data: createDemoMarket(), source: 'demo'};
}

function readState(): SavedState {
  try {
    const raw = sessionStorage.getItem(browserKey(stateKey));
    if (!raw) return {};
    const value: unknown = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as SavedState : {};
  } catch { return {}; }
}

function radarLinkAtLoad() {
  const params = new URLSearchParams(location.search);
  const code = params.get('industry'), date = params.get('date');
  if (!code || !/^ti\d{6}$/.test(code) || !date || !Rotation.validDate(date)) return null;
  const ref = document.referrer && new URL(document.referrer);
  const from = ref && ref.origin === location.origin ? ref.pathname : '';
  return {code, date, from};
}

// Restore an observation pool only from its matching valid local cache or demo.
function loadMarket(pool?: Pool): {data: MarketData; source: SourceKey} {
  if (pool === 'industry') {
    const stored = readCache('industry');
    return stored ? {data: stored.data, source: stored.key} : {data: createDemoMarket(), source: 'demo'};
  }
  if (pool === 'etf') {
    let activeKey: string | null = null;
    try { activeKey = localStorage.getItem(browserKey(cacheKey)); } catch { /* optional */ }
    if (activeKey === 'demo') return {data: createDemoMarket(), source: 'demo'};
    const stored = readCache('fuyao');
    return stored ? {data: stored.data, source: stored.key} : {data: createDemoMarket(), source: 'demo'};
  }
  return loadInitial();
}

function bootstrap() {
  const radar = radarLinkAtLoad();
  const saved = readState();
  const params = new URLSearchParams(location.search);
  const hasUrl = ['pool', 'date', 'base', 'span', 'q', 'list', 'view', 'scope'].some(key => params.has(key));
  const rawPool = radar ? null : hasUrl ? params.get('pool') : saved.pool;
  const pool: Pool | undefined = rawPool === 'etf' || rawPool === 'industry' ? rawPool : undefined;
  const market = radar ? loadInitial() : loadMarket(pool);
  const data = market.data, source = market.source;

  const rawSpan = radar ? null : hasUrl ? params.get('span') : saved.span != null ? String(saved.span) : null;
  const spanNum = Number(rawSpan);
  const span: Span = spans.includes(spanNum as Span) ? spanNum as Span : 5;

  const rawBase = radar ? null : hasUrl ? params.get('base') : typeof saved.base === 'string' ? saved.base : null;
  const base = rawBase && Rotation.indices[rawBase] && data.prices[rawBase] ? rawBase : Rotation.baseCode;

  const rawDate = radar ? null : hasUrl ? params.get('date') : typeof saved.date === 'string' ? saved.date : null;
  const dateIndex = rawDate && Rotation.validDate(rawDate) ? data.dates.indexOf(rawDate) : -1;
  const last = data.dates.length - 1;
  const t = dateIndex >= Math.max(Rotation.historySize, 20 + span) && dateIndex <= last ? dateIndex : last;

  const rawQ = radar ? null : hasUrl ? params.get('q') : saved.q;
  const qNum = rawQ == null || rawQ === '' ? NaN : Number(rawQ);
  const filter = Number.isInteger(qNum) && qNum >= 0 && qNum <= 3 ? qNum : null;

  const rawView = radar ? null
    : hasUrl && params.has('view') ? params.get('view') : saved.view;
  const table = location.hash === '#rows' || rawView === 'rows';

  const rawList = radar ? null : hasUrl ? params.get('list') : saved.list;
  const board: TrackView = rawList === 'movers' || rawList === 'roundTrips' || rawList === 'streak' ? rawList : 'movers';

  const rawScope = radar ? null : hasUrl ? params.get('scope') : saved.scope;
  const scope: RowScope = rawScope === 'moved' || rawScope === 'newLead' || rawScope === 'keepLead' ? rawScope : 'all';

  return {data, source, cached: source !== 'demo', t, span, base, table, filter, scope, board, radar};
}

export function RotationPage() {
  const boot = useMemo(bootstrap, []);
  const [data, setData] = useState<MarketData>(boot.data);
  const [source, setSource] = useState<SourceKey>(boot.source);
  const [cached, setCached] = useState(boot.cached);
  const hasEtfCache = useMemo(() => source === 'demo' && !!readCache('fuyao'), [source]);
  const [t, setT] = useState(boot.t);
  const [span, setSpan] = useState<Span>(boot.span);
  const [base, setBase] = useState(boot.base);
  const [trace, setTrace] = useState(true);
  const [useBubbles, setUseBubbles] = useState(false);
  const [table, setTable] = useState(boot.table);
  const [filter, setFilter] = useState<number | null>(boot.filter);
  const [scope, setScope] = useState<RowScope>(boot.scope);
  const [board, setBoard] = useState<TrackView>(boot.board);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('x');
  const [descending, setDescending] = useState(true);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const [modal, setModal] = useState<ModalState>(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [zoom, setZoom] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const radarAttempted = useRef(false);
  const radarHandled = useRef(false);
  const [radarDone, setRadarDone] = useState(boot.radar === null);

  const snap = useMemo(() => Rotation.snapshot(data, base, t, span), [data, base, t, span]);
  const hasAmounts = snap.rows.some(r => r.turnover != null);
  const bubbles = useBubbles && hasAmounts;
  const rows = useMemo(
    () => table ? visibleRows(snap, {filter, movedOnly: false, scope, query, sort, descending}) : [],
    [table, snap, filter, scope, query, sort, descending]
  );
  const benchmarks = useMemo(() => Object.keys(Rotation.indices).filter(k => data.prices[k]), [data]);
  const title = table ? '行业明细' : '行业轮动象限图';
  const note = source === 'demo'
    ? '示例数据 · 点位据参考图近似复原，历史轨迹、指数曲线与成交额均为模拟'
    : sourceLabels[source] + ' · 数据截至 ' + data.dates.at(-1) +
      (data.calendarVerified ? ' · 同花顺交易日历' : ' · 按沪深300日期对齐，交易日历未核验');

  const notify = useCallback((msg: string) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(''), 3400);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  useEffect(() => {
    document.body.classList.toggle('zoom', zoom);
    return () => { document.body.classList.remove('zoom'); };
  }, [zoom]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modal === null && zoom) setZoom(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [modal, zoom]);

  // A new snapshot or view invalidates any highlighted industry.
  useEffect(() => { setFocusCode(null); }, [snap, table]);

  // Only an explicit link from the local radar or close review may initiate a sync.
  useEffect(() => {
    const target = boot.radar;
    if (!target) return;
    const {date} = target;
    if (source !== 'industry' || !data.dates.includes(date)) {
      if (radarAttempted.current) return;
      radarAttempted.current = true;
      const stored = readCache('industry');
      if (stored?.data.dates.includes(date)) setMarket(stored.data, 'industry', true);
      else if (target.from === '/radar.html' || target.from === '/brief.html') void sync('industry');
      else notify('请同步同花顺行业指数以查看该板块。');
    }
  }, []);

  useEffect(() => {
    const target = boot.radar;
    if (!target || radarHandled.current || source !== 'industry') return;
    const {code, date} = target;
    if (!data.dates.includes(date) && data === boot.data) return;
    radarHandled.current = true;
    setRadarDone(true);
    history.replaceState(null, '', location.pathname);
    const index = data.dates.indexOf(date);
    if (index < Rotation.historySize || !Rotation.snapshot(data, Rotation.baseCode, index, 5).rows.some(r => r.code === code)) {
      notify('该行业在目标交易日没有完整的轮动数据。');
      return;
    }
    setT(index);
    setBase(Rotation.baseCode);
    setModal({kind: 'detail', code, archiveOnly: target.from === '/brief.html'});
  }, [source, data]);

  useEffect(() => {
    if (!radarDone) return;
    const pool: Pool = data.sectorNames ? 'industry' : 'etf';
    const date = data.dates[t];
    const view: SavedView = table ? 'rows' : 'chart';
    const saved: SavedState = {pool, date, base, span, q: filter, list: board, view, scope};
    try { sessionStorage.setItem(browserKey(stateKey), JSON.stringify(saved)); } catch { /* optional */ }
    const params = new URLSearchParams({pool, base, span: String(span), list: board, view});
    if (date) params.set('date', date);
    if (filter !== null) params.set('q', String(filter));
    if (scope !== 'all') params.set('scope', scope);
    const hash = table && location.hash === '#rows' ? '#rows' : '';
    try { history.replaceState(null, '', location.pathname + '?' + params.toString() + hash); } catch { /* optional */ }
  }, [radarDone, data, t, base, span, filter, board, table, scope]);

  function switchView(asTable: boolean, changes?: boolean) {
    setTable(asTable);
    if (changes != null) {
      setScope(changes ? 'moved' : 'all');
      setFilter(null);
      setQuery('');
      setSort(changes ? 'distance' : 'x');
      setDescending(true);
    }
    window.scrollTo({top: 0, behavior: 'instant'});
  }

  function setMarket(next: MarketData, key: SourceKey, fromCache = false) {
    setCached(fromCache);
    try { localStorage.setItem(browserKey(cacheKey), key); } catch { /* optional */ }
    setData(next);
    setSource(key);
    setT(next.dates.length - 1);
    if (!next.prices[base]) setBase(Rotation.baseCode);
    setFilter(null);
    setScope('all');
    setQuery('');
    setModal(null);
  }

  function report(msg: string) {
    if (modal?.kind === 'source') setFeedback(msg);
    else notify(msg);
  }

  function applyMarket(next: MarketData, key: SourceKey) {
    setMarket(next, key);
    let saved = true;
    try { localStorage.setItem(browserKey(poolKey(key)), JSON.stringify({data: next, key})); } catch { saved = false; }
    notify('已载入 ' + next.dates.length + ' 个交易日' + (saved ? '' : '，当前浏览器无法保存缓存'));
  }

  async function sync(key: SourceKey) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/' + key, {
        method: 'POST', headers: apiHeaders(), signal: AbortSignal.timeout(key === 'industry' ? 75000 : 45000)
      });
      const payload = await response.json();
      if (!response.ok) { report(payload.error || '日线同步失败，当前行情未变。'); return; }
      applyMarket(payload, key);
    } catch {
      report('无法连接行情服务。请检查本地服务或导入 CSV。');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function pickSource(key: SourceKey) {
    if (key === 'demo') {
      setBase(Rotation.baseCode);
      setSpan(5);
      setTrace(true);
      setMarket(createDemoMarket(), 'demo');
    } else if (key === 'csv') {
      fileRef.current?.click();
    } else {
      sync(key);
    }
  }

  function showSources() {
    setFeedback('');
    setModal({kind: 'source'});
  }

  function pickPool(industry: boolean) {
    if (busyRef.current) return;
    if (industry === !!data.sectorNames) return;
    const stored = readCache(industry ? 'industry' : 'fuyao');
    if (stored) setMarket(stored.data, stored.key, true);
    else if (industry) void sync('industry');
    else showSources();
  }

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    e.target.value = '';
    if (f.size > 8 * 1024 * 1024) { report('文件过大，请选择 8 MB 以内的 CSV。'); return; }
    try { applyMarket(Rotation.fromCSV(await f.text()), 'csv'); }
    catch (err) { report((err as Error).message); }
  }

  function openDetail(code: string) {
    if (snap.rows.some(r => r.code === code)) setModal({kind: 'detail', code});
  }

  function pickBase(code: string) {
    setBase(code);
    setFilter(null);
    notify('比较基准已切换为' + Rotation.indices[code]);
    window.scrollTo({top: 0, behavior: 'smooth'});
  }

  function onSort(key: SortKey) {
    setDescending(sort === key ? !descending : true);
    setSort(key);
  }

  function onExport() {
    if (table) downloadDetailCsv(snap, rows, source, base);
    else exportPng({data, snap, source, base, t, span, trace, filter, bubbles}, notify);
  }

  const detail = modal?.kind === 'detail' ? snap.rows.find(r => r.code === modal.code) : undefined;
  const modalTitle = modal?.kind === 'help' ? '指标说明'
    : modal?.kind === 'detail' && detail ? detail.name + ' · ' + codeText(detail.code)
    : modal?.kind === 'source' ? '数据来源' : '';

  return (
    <>
      <TopBar feedName={sourceLabels[source]} live={source !== 'demo'}
        onHelp={() => setModal({kind: 'help'})}
        onSource={showSources}>
        <button id="navChart" className={!table ? 'active' : ''} onClick={() => switchView(false)}><Icon name="grid"/>行业轮动</button>
        <button id="navRows" className={table ? 'active' : ''} onClick={() => switchView(true)}><Icon name="list"/>行业明细</button>
        <a href="./style.html"><Icon name="style"/>市场风格</a>
        <a href="./radar.html"><Icon name="radar"/>主线雷达</a>
        <a href="./sentiment.html"><Icon name="activity"/>市场情绪</a>
      </TopBar>
      <main className="wrap">
        <section className="headline">
          <div className="title"><h1 id="title">{title}</h1><span id="total">{snap.rows.length} 个{data.sectorNames ? '行业指数' : '行业 ETF'}</span></div>
          <div className="buttons">
            <div className="dates">
              <button id="previous" aria-label="上一交易日" disabled={t <= Rotation.historySize} onClick={() => setT(v => v - 1)}><Icon name="left"/></button>
              <label className="date-label"><Icon name="calendar"/><span id="dateText">{snap.date}</span>
                <select id="date" aria-label="选择交易日" value={t} onChange={e => setT(Number(e.target.value))}>
                  {data.dates.map((day, i) => i >= Rotation.historySize ? <option key={day} value={i}>{day}</option> : null).reverse()}
                </select>
              </label>
              <button id="next" aria-label="下一交易日" disabled={t === data.dates.length - 1} onClick={() => setT(v => v + 1)}><Icon name="right"/></button>
            </div>
            <button className="primary" id="export" aria-label={table ? '导出 CSV' : '导出图片'}
              disabled={table && rows.length === 0} onClick={onExport}>
              <Icon name="download"/><span>{table ? '导出 CSV' : '导出图片'}</span>
            </button>
          </div>
        </section>
        <div className="universe">
          <div className="segments" aria-label="观察池">
            <button className={!data.sectorNames ? 'active' : ''} aria-pressed={!data.sectorNames}
              disabled={busy} onClick={() => data.sectorNames ? pickPool(false) : showSources()}>行业 ETF</button>
            <button className={data.sectorNames ? 'active' : ''} aria-pressed={!!data.sectorNames}
              disabled={busy} onClick={() => pickPool(true)}>同花顺行业指数</button>
          </div>
          <span role="status">{busy ? '正在同步日线…' : (cached ? '本地缓存 · ' : '') + sourceLabels[source] + ' · ' + data.dates.at(-1)}</span>
          {source !== 'demo' && source !== 'csv' && <button className="inline" disabled={busy}
            onClick={() => void sync(source)}>刷新日线</button>}
          {hasEtfCache && <button className="inline" disabled={busy} onClick={() => {
            const previous = readCache('fuyao');
            if (previous) setMarket(previous.data, previous.key, true);
          }}>恢复 ETF 缓存</button>}
        </div>
        {data.calendarVerified === false && <p className="data-warning">交易日历未核验，按本地沪深300日期计算。建议重新同步核对日期。</p>}
        {data.expectedDate && data.expectedDate > data.dates.at(-1)! && <p className="data-warning">
          {data.expectedDate} 日线尚未就绪，当前显示最近可用收盘日。</p>}
        {snap.missing.length > 0 && <details className="data-warning">
          <summary>{snap.missing.length} 个行业因标的或基准缺价未参与比较，查看日期</summary>
          {snap.missing.map(m => <div key={m.code}>{m.name} · {codeText(m.code)} · {m.dates.join('、')}</div>)}
        </details>}
        <div id="dashboard" className={table ? 'dashboard rows' : 'dashboard'}>
          <section className="card main-card" id="plotCard" aria-label="行业相对强弱与动量">
            <div className="controls">
              <label className="benchmark"><span>基准</span><b id="baseName">{Rotation.indices[base]}</b><Icon name="down"/>
                <select aria-label="比较基准" id="benchmark" value={base}
                  onChange={e => { setBase(e.target.value); setFilter(null); }}>
                  {benchmarks.map(code => <option key={code} value={code}>{Rotation.indices[code]}</option>)}
                </select>
              </label>
              <div className="segments" aria-label="对比周期" id="spans" title="仅改变比较日。横轴固定 20 日，纵轴固定 5 日。">
                {spans.map(v => (
                  <button key={v} data-span={v} className={v === span ? 'active' : ''} aria-pressed={v === span}
                    aria-label={Rotation.periods[v]} title={`对比${v}日前`}
                    onClick={() => setSpan(v)}>{`对比${v}日前`}</button>
                ))}
              </div>
              {!table && (
                <div className="chart-tools">
                  {hasAmounts && <label className="toggle">
                    <input type="checkbox" id="bubbles" checked={bubbles} onChange={e => setUseBubbles(e.target.checked)}/>
                    <span></span>量价气泡
                  </label>}
                  <label className="toggle">
                    <input type="checkbox" id="trace" checked={trace} onChange={e => setTrace(e.target.checked)}/><span></span>轮动轨迹
                  </label>
                  <span className="divider"></span>
                  <button id="expand" title={zoom ? '还原图表' : '放大图表'} aria-label={zoom ? '还原图表' : '放大图表'}
                    onClick={() => setZoom(v => !v)}><Icon name={zoom ? 'shrink' : 'expand'}/></button>
                </div>
              )}
              {table && (
                <label className="search">
                  <Icon name="search"/>
                  <input id="query" placeholder="行业或代码" aria-label="搜索行业或代码" value={query}
                    onChange={e => setQuery(e.target.value)}/>
                </label>
              )}
            </div>
            {!table && (
              <QuadrantChart snap={snap} span={span} trace={trace} bubbles={bubbles} filter={filter} focusCode={focusCode}
                onFocusCode={setFocusCode} onSelect={openDetail}/>
            )}
            {!table && bubbles && <div className="bubble-key">
              <span>大小 · {data.sectorNames ? '行业指数' : 'ETF'}成交额</span>
              <span>深浅 · 对比前 20 日均额</span>
              <span><i/><i/><i/> 0.5 / 1 / 2 倍及以上</span>
              {snap.rows.some(row => row.amountRatio === null) && <span>灰点缺成交额，最浅色缺额比</span>}
            </div>}
            <div id="summary" className="summary" aria-label="按象限筛选行业">
              {Rotation.groups.map((name, q) => (
                <button key={q} style={paletteStyle(q)} className={q === filter ? 'active' : ''} aria-pressed={q === filter}
                  title={'筛选' + name + '行业，再次点击清除'} data-q={q} onClick={() => setFilter(filter === q ? null : q)}>
                  <span className="dot"></span><b>{name}</b><strong>{snap.current[q]}</strong>
                  <small>{previousLabel[span]} {snap.past[q]}</small>
                </button>
              ))}
            </div>
            {table && (
              <TableView rows={rows} span={span} scope={scope} sort={sort} descending={descending}
                onAll={() => { setScope('all'); setFilter(null); setQuery(''); }}
                onChanges={() => setScope('moved')}
                onNewLead={() => setScope('newLead')}
                onKeepLead={() => setScope('keepLead')}
                onSort={onSort} onSelect={openDetail}/>
            )}
          </section>
          {!table && (
            <TrackingPanel snap={snap} span={span} view={board} onView={setBoard} focusCode={focusCode} onHoverCode={setFocusCode}
              onSelect={openDetail} onShowAll={changes => switchView(true, changes)}
              onHelp={() => setModal({kind: 'help'})}/>
          )}
        </div>
        <section id="market">
          <div className="market-title"><h2>主要指数</h2><span><em></em>60 日均线</span></div>
          <IndexTiles data={data} t={t} onPick={pickBase}/>
        </section>
        <footer><span id="note">{note}</span><span>仅供研究，不构成投资建议</span></footer>
      </main>
      <div id="toast" role="status" hidden={!toast}>{toast}</div>
      <Modal open={modal !== null} title={modalTitle} onClose={() => setModal(null)}>
        {modal?.kind === 'help' && <HelpContent/>}
        {modal?.kind === 'detail' && detail && (
          <>
            <DetailContent row={detail} snap={snap} data={data} base={base} source={source} t={t} span={span}/>
            {data.sectorNames && (!modal.archiveOnly && t === data.dates.length - 1
              ? <IndustryMembers key={detail.code} code={detail.code} closeDate={snap.date}/>
              : <IndustryMembers key={detail.code + snap.date} code={detail.code} closeDate={snap.date} historical/>)}
          </>
        )}
        {modal?.kind === 'source' && (
          <SourceModalContent source={source} latestDate={data.dates.at(-1) ?? ''} busy={busy} feedback={feedback}
            onPick={pickSource} onExample={downloadDemoCsv}/>
        )}
      </Modal>
      <input type="file" accept=".csv,text/csv" id="file" hidden ref={fileRef} onChange={onFile}/>
    </>
  );
}
