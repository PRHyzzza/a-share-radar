import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {ChangeEvent} from 'react';
import * as Rotation from '../shared/rotation.ts';
import {createDemo} from '../shared/demo.ts';
import type {MarketData, RawSeries, SortKey, SourceKey, Span} from '../shared/types.ts';
import {TopBar} from '../components/TopBar.tsx';
import {Icon} from '../components/Icon.tsx';
import {Modal} from '../components/Modal.tsx';
import {paletteStyle} from '../components/Chip.tsx';
import {QuadrantChart} from '../components/rotation/QuadrantChart.tsx';
import {TrackingPanel} from '../components/rotation/TrackingPanel.tsx';
import {IndexTiles} from '../components/rotation/IndexTiles.tsx';
import {TableView} from '../components/rotation/TableView.tsx';
import {DetailContent, HelpContent, SourceModalContent} from '../components/rotation/modals.tsx';
import {codeText, previousLabel, sourceLabels} from '../lib/format.ts';
import {visibleRows} from '../lib/rows.ts';
import {downloadDemoCsv, downloadDetailCsv, exportPng} from '../lib/export.ts';

const cacheKey = 'jianwei.local.daily.1';
const spans: Span[] = [5, 10, 20];
const cachedSources: SourceKey[] = ['csv', 'fuyao', 'tencent'];

type ModalState = null | {kind: 'help'} | {kind: 'detail'; code: string} | {kind: 'source'};

interface StoredCache {
  data: MarketData;
  key: SourceKey;
}

function loadInitial(): {data: MarketData; source: SourceKey} {
  try {
    const stored = JSON.parse(localStorage.getItem(cacheKey) ?? 'null') as StoredCache | null;
    if (stored && cachedSources.includes(stored.key)) {
      const {dates, prices} = stored.data;
      if (!dates.every(Rotation.validDate)) throw Error();
      const history: RawSeries = {};
      for (const c of Rotation.symbols) if (prices[c])
        history[c] = Object.fromEntries(dates.map((date, i) => [date, prices[c][i]]));
      return {data: Rotation.align(history), source: stored.key};
    }
  } catch { /* ignore a broken or unavailable cache */ }
  return {data: createDemo(), source: 'demo'};
}

export function RotationPage() {
  const initial = useMemo(loadInitial, []);
  const [data, setData] = useState<MarketData>(initial.data);
  const [source, setSource] = useState<SourceKey>(initial.source);
  const [t, setT] = useState(initial.data.dates.length - 1);
  const [span, setSpan] = useState<Span>(5);
  const [base, setBase] = useState(Rotation.baseCode);
  const [trace, setTrace] = useState(true);
  const [table, setTable] = useState(() => location.hash === '#rows');
  const [filter, setFilter] = useState<number | null>(null);
  const [movedOnly, setMovedOnly] = useState(false);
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

  const snap = useMemo(() => Rotation.snapshot(data, base, t, span), [data, base, t, span]);
  const rows = useMemo(
    () => table ? visibleRows(snap, {filter, movedOnly, query, sort, descending}) : [],
    [table, snap, filter, movedOnly, query, sort, descending]
  );
  const benchmarks = useMemo(() => Object.keys(Rotation.indices).filter(k => data.prices[k]), [data]);
  const title = table ? '行业明细' : '行业轮动象限图';
  const note = source === 'demo'
    ? '示例数据 · 点位据参考图近似复原，历史轨迹与指数曲线为模拟'
    : sourceLabels[source] + ' · 数据截至 ' + snap.date + ' · 按共同交易日计算';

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

  function switchView(asTable: boolean, changes = false) {
    setTable(asTable);
    setMovedOnly(changes);
    setFilter(null);
    setQuery('');
    setSort(changes ? 'distance' : 'x');
    setDescending(true);
    window.scrollTo({top: 0, behavior: 'instant'});
  }

  function setMarket(next: MarketData, key: SourceKey) {
    setData(next);
    setSource(key);
    setT(next.dates.length - 1);
    if (!next.prices[base]) setBase(Rotation.baseCode);
    setFilter(null);
    setMovedOnly(false);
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
    try { localStorage.setItem(cacheKey, JSON.stringify({data: next, key})); } catch { saved = false; }
    notify('已载入 ' + next.dates.length + ' 个交易日' + (saved ? '' : '，当前浏览器无法保存缓存'));
  }

  async function sync(key: SourceKey) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/' + key, {
        method: 'POST', headers: {'X-Market-Action': 'sync'}, signal: AbortSignal.timeout(30000)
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
      try { localStorage.removeItem(cacheKey); } catch { /* ignore */ }
      setBase(Rotation.baseCode);
      setSpan(5);
      setTrace(true);
      setMarket(createDemo(), 'demo');
    } else if (key === 'csv') {
      fileRef.current?.click();
    } else {
      sync(key);
    }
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
    else exportPng({data, snap, source, base, t, span, trace, filter}, notify);
  }

  const detail = modal?.kind === 'detail' ? snap.rows.find(r => r.code === modal.code) : undefined;
  const modalTitle = modal?.kind === 'help' ? '指标说明'
    : modal?.kind === 'detail' && detail ? detail.name + ' · ' + codeText(detail.code)
    : modal?.kind === 'source' ? '数据来源' : '';

  return (
    <>
      <TopBar feedName={sourceLabels[source]} live={source !== 'demo'}
        onHelp={() => setModal({kind: 'help'})}
        onSource={() => { setFeedback(''); setModal({kind: 'source'}); }}>
        <button id="navChart" className={!table ? 'active' : ''} onClick={() => switchView(false)}><Icon name="grid"/>行业轮动</button>
        <button id="navRows" className={table ? 'active' : ''} onClick={() => switchView(true)}><Icon name="list"/>行业明细</button>
        <a href="./sentiment.html"><Icon name="activity"/>市场情绪</a>
      </TopBar>
      <main className="wrap">
        <section className="headline">
          <div className="title"><h1 id="title">{title}</h1><span id="total">{snap.rows.length} 个行业 ETF</span></div>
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
        <div id="dashboard" className={table ? 'dashboard rows' : 'dashboard'}>
          <section className="card main-card" id="plotCard" aria-label="行业相对强弱与动量">
            <div className="controls">
              <label className="benchmark"><span>基准</span><b id="baseName">{Rotation.indices[base]}</b><Icon name="down"/>
                <select aria-label="比较基准" id="benchmark" value={base}
                  onChange={e => { setBase(e.target.value); setFilter(null); }}>
                  {benchmarks.map(code => <option key={code} value={code}>{Rotation.indices[code]}</option>)}
                </select>
              </label>
              <div className="segments" aria-label="对比周期" id="spans">
                {spans.map(v => (
                  <button key={v} data-span={v} className={v === span ? 'active' : ''} aria-pressed={v === span}
                    onClick={() => setSpan(v)}>{Rotation.periods[v]}</button>
                ))}
              </div>
              {!table && (
                <div className="chart-tools">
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
              <QuadrantChart snap={snap} span={span} trace={trace} filter={filter} focusCode={focusCode}
                onFocusCode={setFocusCode} onSelect={openDetail}/>
            )}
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
              <TableView rows={rows} span={span} movedOnly={movedOnly} sort={sort} descending={descending}
                onAll={() => { setMovedOnly(false); setFilter(null); setQuery(''); }}
                onChanges={() => setMovedOnly(true)}
                onSort={onSort} onSelect={openDetail}/>
            )}
          </section>
          {!table && (
            <TrackingPanel snap={snap} span={span} focusCode={focusCode} onHoverCode={setFocusCode}
              onSelect={openDetail} onShowAll={() => switchView(true, snap.movers.length > 0)}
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
          <DetailContent row={detail} snap={snap} data={data} base={base} source={source} t={t} span={span}/>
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
