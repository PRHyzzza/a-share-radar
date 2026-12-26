import {useEffect, useRef, useState} from 'react';
import type {HistoryPayload, SentimentPayload} from '../shared/types.ts';
import {TopBar} from '../components/TopBar.tsx';
import {Icon} from '../components/Icon.tsx';
import {Modal} from '../components/Modal.tsx';
import {Gauge} from '../components/sentiment/Gauge.tsx';
import {Distribution} from '../components/sentiment/Distribution.tsx';
import {Indicators} from '../components/sentiment/Indicators.tsx';
import {Ladder} from '../components/sentiment/Ladder.tsx';
import {TrendChart} from '../components/sentiment/TrendChart.tsx';
import * as M from '../lib/sentiment.ts';
import type {TrendDay, TrendMode} from '../lib/sentiment.ts';
import {download} from '../lib/export.ts';

type ModalKind = null | 'help' | 'source';
const BOM = String.fromCharCode(0xfeff);

async function request<T>(path: string, ms: number): Promise<T> {
  const response = await fetch('/api/sentiment' + path, {
    method: 'POST', headers: {'X-Market-Action': 'sync'}, signal: AbortSignal.timeout(ms)
  });
  const payload = await response.json();
  if (!response.ok) throw Error(payload.error || '行情请求失败。');
  return payload;
}

function friendly(e: unknown): string {
  const err = e as Error;
  return err.name === 'TimeoutError' ? '行情请求超时。'
    : /^[一-鿿]/.test(err.message) ? err.message : '无法访问行情服务，请检查本地服务。';
}

function HelpContent() {
  return (
    <>
      <h3>情绪温度</h3>
      <p>自定义观察指标，取整后介于 0 与 100。上涨占比 × 60 ＋ 封板率 × 40，两项均取小数。以 20、40、60、80 分为界，依次为冰点、偏冷、分化、偏热、过热。缺少任一项或交易日不同就不计算。快照时间按交易日历归到最近交易日（周末、节假日归到上一交易日）后再与涨停统计比对。</p>
      <h3>涨跌分布</h3>
      <p>沪深北全 A 快照，剔除无成交或涨跌幅无效的记录。上涨占比为上涨家数除以有效家数，平盘计入分母。涨跌比为上涨家数除以下跌家数。分布横轴单位为 %，恰好 ±3%、±5%、±7% 计入离零更远的一档。</p>
      <h3>涨停与连板</h3>
      <p>涨停、炸板、封板率与各档晋级率均取自同花顺涨停统计，样本范围可能与行情快照不同。首板无晋级率。五板以上为合并档，最高连板仅取精确板数。横条按各档家数相对最大档绘制。</p>
      <h3>近 10 日走势</h3>
      <p>按上海交易日历取最近 10 个收盘日，15 点前不含当日。空值用 — 表示。示例与真实行情分开显示。</p>
    </>
  );
}

export function SentimentPage() {
  const [state, setState] = useState<SentimentPayload | null>(null);
  const [demo, setDemo] = useState(false);
  const [days, setDays] = useState<TrendDay[]>([]);
  const [mode, setMode] = useState<TrendMode>('count');
  const [selected, setSelected] = useState(0);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const startedRef = useRef(false);
  const [waiting, setWaiting] = useState('正在获取全 A 行情…');
  const [issue, setIssue] = useState('');
  const [sampleVisible, setSampleVisible] = useState(false);
  const [message, setMessage] = useState('');
  const [historyNote, setHistoryNote] = useState('按交易日加载最近 10 个收盘日的涨停统计。');
  const [modal, setModal] = useState<ModalKind>(null);

  async function refresh() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    if (state) setMessage('正在请求同花顺行情…');
    else {
      setWaiting('正在获取全 A 行情…');
      setIssue('正在同步涨停统计和个股快照');
      setSampleVisible(false);
    }
    try {
      const next = await request<SentimentPayload>('', 30000);
      // Same-day refreshes update the last history bar; a new day or leaving the
      // demo sample discards history loaded for the previous session.
      if (demo || state?.board?.date !== next.board?.date) setDays([]);
      else if (days.length && next.board?.date === days.at(-1)!.date) setDays([...days.slice(0, -1), next.board!]);
      setDemo(false);
      setState(next);
      setMessage(next.warnings.join(' '));
    } catch (e) {
      const msg = friendly(e);
      if (state) setMessage(msg + ' 保留上次显示的数据。');
      else { setWaiting('行情同步失败'); setIssue(msg); setSampleVisible(true); }
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  function showExample() {
    if (pendingRef.current) return;
    const history = M.sampleHistory();
    setDemo(true);
    setState(M.example());
    setDays(history);
    setSelected(history.length - 1);
    setMessage('');
  }

  async function loadHistory() {
    if (pendingRef.current || demo) return;
    pendingRef.current = true;
    setPending(true);
    setHistoryNote('正在同步交易日历与涨停统计…');
    try {
      const result = await request<HistoryPayload>('/history', 45000);
      setDays(result.days);
      setSelected(result.days.length - 1);
      setHistoryNote('按交易日加载最近 10 个收盘日的涨停统计。');
    } catch (e) {
      setHistoryNote(friendly(e));
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void refresh();
    // Only on first entry; later refreshes come from user actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function exportCsv() {
    if (!state) return;
    const {board: b, market: m} = state;
    const rows = M.exportRows(state, demo, days);
    const stamp = (m ?? b)?.date ?? '';
    download(new Blob([BOM + rows.map(row => row.map(v => v == null ? '' : v).join(',')).join('\r\n')],
      {type: 'text/csv;charset=utf-8'}), '市场情绪_' + (demo ? '示例_' : '') + stamp + '.csv');
  }

  const board = state?.board ?? null, market = state?.market ?? null;
  // Only show the ready time when it belongs to the resolved trading day; on weekends
  // and holidays the ready time is the fetch time, not a session time.
  const stamp = state
    ? ((market ?? board)?.date ?? '') +
      (market && market.date === M.day(market.timestamp) ? ' ' + M.time(market.timestamp) : '') +
      (demo ? ' · 示例' : '')
    : '';
  const note = demo ? '示例数据 · 所有数值均为模拟' : '同花顺 · 北京时间 · 快照分批采集，缓存 60 秒';
  const feedName = demo ? '示例数据' : '同花顺';
  const activeIndex = days.length ? Math.min(selected, days.length - 1) : 0;

  return (
    <>
      <TopBar feedName={feedName} live={!demo} sourceLabel="数据来源"
        onHelp={() => setModal('help')} onSource={() => setModal('source')}>
        <a href="./index.html"><Icon name="grid"/>行业轮动</a>
        <a href="./index.html#rows"><Icon name="list"/>行业明细</a>
        <a className="active" href="./sentiment.html" aria-current="page"><Icon name="activity"/>市场情绪</a>
      </TopBar>
      <main className="wrap">
        <section className="headline">
          <div className="title"><h1>市场情绪</h1><span id="stamp">{stamp}</span></div>
          <div className="buttons">
            <button id="export" disabled={!state} onClick={exportCsv}><Icon name="download"/>导出 CSV</button>
            <button id="refresh" className="primary" disabled={pending} onClick={() => void refresh()}><Icon name="refresh"/>刷新行情</button>
          </div>
        </section>
        <div id="message" role="status" hidden={!message}>{message}</div>
        <section className="card" id="empty" hidden={state !== null}>
          <h2 id="waiting">{waiting}</h2>
          <p id="issue">{issue}</p>
          <button id="sample" hidden={!sampleVisible} disabled={pending} onClick={showExample}>查看示例数据</button>
        </section>
        <div id="panels" hidden={state === null} aria-busy={pending}>
          <div className="overview">
            <section className="card temperature">
              <div className="heading">
                <h2>情绪温度</h2>
                <button id="formula" onClick={() => setModal('help')}>计算口径 <span>↗</span></button>
              </div>
              {state && <Gauge state={state} />}
            </section>
            <Distribution market={market} />
          </div>
          <Indicators board={board} />
          <div className="detail">
            <Ladder board={board} />
            <TrendChart days={days} mode={mode} selected={activeIndex} historyNote={historyNote} pending={pending}
              onSelect={setSelected} onMode={setMode} onLoadHistory={() => void loadHistory()} />
          </div>
        </div>
        <footer><span id="note">{note}</span><span>仅供研究，不构成投资建议</span></footer>
      </main>
      <Modal open={modal !== null} onClose={() => setModal(null)}
        title={modal === 'help' ? '市场情绪 · 计算口径' : modal === 'source' ? '数据来源' : ''}>
        {modal === 'help' && <HelpContent />}
        {modal === 'source' && (
          <>
            <button className="source-item" id="live" onClick={() => { setModal(null); void refresh(); }}>同花顺 · 同步市场情绪</button>
            <button className="source-item" id="demo" onClick={() => { setModal(null); showExample(); }}>示例数据 · 模拟行情</button>
          </>
        )}
      </Modal>
    </>
  );
}
