import {apiHeaders} from '../lib/access.ts';
import {useEffect, useRef, useState} from 'react';
import type {BoardStats, HistoryPayload, SentimentPayload} from '../shared/types.ts';
import {TopBar} from '../components/TopBar.tsx';
import {Icon} from '../components/Icon.tsx';
import {Modal} from '../components/Modal.tsx';
import {Gauge} from '../components/sentiment/Gauge.tsx';
import {Distribution} from '../components/sentiment/Distribution.tsx';
import {Indicators} from '../components/sentiment/Indicators.tsx';
import {LimitPools} from '../components/sentiment/LimitPools.tsx';
import {Ladder} from '../components/sentiment/Ladder.tsx';
import {BoardLadder} from '../components/sentiment/BoardLadder.tsx';
import {YesterdayFeedback} from '../components/sentiment/YesterdayFeedback.tsx';
import {TrendChart} from '../components/sentiment/TrendChart.tsx';
import * as M from '../lib/sentiment.ts';
import type {TrendDay, TrendMode} from '../lib/sentiment.ts';
import {download} from '../lib/export.ts';

type ModalKind = null | 'help' | 'source';
const BOM = String.fromCharCode(0xfeff);

interface HistoryState {
  days: TrendDay[];
  missing: string[];
  temperatures: Record<string, number>;
}

async function request<T>(path: string, ms: number): Promise<T> {
  const response = await fetch('/api/sentiment' + path, {
    method: 'POST', headers: apiHeaders(), signal: AbortSignal.timeout(ms)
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

function toTrendDay(b: BoardStats): TrendDay {
  return {
    date: b.date, sealed: b.sealed, opened: b.opened, sealRate: b.sealRate,
    highest: b.highest, levels: b.levels
  };
}

function mergeDays(previous: TrendDay[], rows: TrendDay[]): TrendDay[] {
  const map = new Map(previous.map(d => [d.date, d]));
  for (const row of rows) map.set(row.date, row);
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function HelpContent() {
  return (
    <>
      <h3>情绪温度</h3>
      <p>自定义观察指标，取整后介于 0 与 100。上涨占比 × 60 ＋ 封板率 × 40，两项均取小数。评分可用时分别展示上涨占比与封板率的贡献分。以 20、40、60、80 分为界，依次为冰点、偏冷、分化、偏热、过热。缺少任一项或交易日不同就不计算。快照时间按交易日历归到最近交易日（周末、节假日归到上一交易日）后再与涨停统计比对。交易日历不可用、快照日期未核实时只展示各项，不评分。盘中两组数据的就绪时间相差超过 15 分钟时也不评分（15 分钟为工程策略，非交易所规则）；收盘后或周末按日历归到同一收盘日的数据不因就绪时间不同而误判。</p>
      <h3>涨跌分布</h3>
      <p>沪深北全 A 快照，剔除无成交的记录。涨跌幅有效的记录计入分布，上涨占比为上涨家数除以有效家数，平盘计入分母。涨跌比为上涨家数除以下跌家数。分布横轴单位为 %，恰好 ±3%、±5%、±7% 计入离零更远的一档。成交额独立于涨跌幅有效性，有成交但涨跌幅缺失的记录仍计入成交额；任一有成交记录金额缺失时，不展示不完整总额。成交额覆盖展示有成交股票中金额有效家数与应有样本家数之比。</p>
      <h3>涨停与连板</h3>
      <p>涨停、炸板、封板率与各档晋级率均取自同花顺涨停统计，样本范围可能与行情快照不同。首板无晋级率。五板以上为合并档，不当作五进六，最高连板仅取精确板数。横条按各档家数相对最大档绘制。</p>
      <h3>近 10 日走势</h3>
      <p>按上海交易日历取最近 10 个收盘日，15 点前不含当日。已成功获取的交易日按日期复用；最近交易日尚未就绪（3002）时先展示此前日期，可稍后重试补取。可切换涨停与炸板、封板率、最高板、二进三至五板以上各档晋级率及历史温度。历史温度按日期采用历史数据，不用当日温度填补历史；缺失交易日或未知值留空断线，不跨缺口连线。空值用 — 表示。示例与真实行情分开显示。</p>
    </>
  );
}

export function SentimentPage() {
  const [state, setState] = useState<SentimentPayload | null>(null);
  const [demo, setDemo] = useState(false);
  const [history, setHistory] = useState<HistoryState>({days: [], missing: [], temperatures: {}});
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
  const days = history.days, missing = history.missing, temperatures = history.temperatures;

  async function refresh() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    const wasDemo = demo, previousBoardDate = state?.board?.date;
    if (state) setMessage('正在请求同花顺行情…');
    else {
      setWaiting('正在获取全 A 行情…');
      setIssue('正在同步涨停统计和个股快照');
      setSampleVisible(false);
    }
    try {
      const next = await request<SentimentPayload>('', 30000);
      setState(next);
      setDemo(false);
      // Same-day refreshes update the last history bar (or fill a missing latest
      // session); a new day or leaving the demo sample discards old history.
      setHistory(previous => {
        if (wasDemo || previousBoardDate !== next.board?.date) return {days: [], missing: [], temperatures: {}};
        const fresh = next.board;
        if (!fresh) return previous;
        const row = toTrendDay(fresh);
        const hasDay = previous.days.some(d => d.date === row.date);
        const wasMissing = previous.missing.includes(row.date);
        const nextDays = hasDay
          ? previous.days.map(d => d.date === row.date ? row : d)
          : wasMissing
            ? [...previous.days, row].sort((a, b) => a.date.localeCompare(b.date))
            : previous.days;
        return {days: nextDays, missing: previous.missing.filter(date => date !== row.date), temperatures: previous.temperatures};
      });
      if (!wasDemo && next.board && previousBoardDate === next.board.date && missing.includes(next.board.date)) {
        const filled = mergeDays(days, [toTrendDay(next.board)]);
        setSelected(Math.max(0, filled.findIndex(d => d.date === next.board!.date)));
      }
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
    const sample = M.sampleHistory();
    setDemo(true);
    setState(M.example());
    setHistory({days: sample, missing: [], temperatures: M.sampleTemperatures()});
    setSelected(sample.length - 1);
    setMessage('');
  }

  async function loadHistory() {
    if (pendingRef.current || demo) return;
    pendingRef.current = true;
    setPending(true);
    setHistoryNote(missing.length ? '正在补取缺失交易日的涨停统计…' : '正在同步交易日历与涨停统计…');
    try {
      const result = await request<HistoryPayload>('/history', 45000);
      const rows = result.days.map(toTrendDay);
      const allowed = result.dates ? new Set(result.dates) : null;
      const merged = mergeDays(allowed ? days.filter(d => allowed.has(d.date)) : days, rows);
      const loaded = new Set(merged.map(d => d.date));
      const nextMissing = [...new Set(result.missing ?? [])].filter(d => !loaded.has(d)).sort();
      const nextTemperatures: Record<string, number> = {};
      for (const [date, value] of Object.entries(temperatures)) {
        if (loaded.has(date) && typeof value === 'number' && Number.isFinite(value)) nextTemperatures[date] = value;
      }
      for (const [date, value] of Object.entries(result.temperatures ?? {})) {
        if (loaded.has(date) && typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100)
          nextTemperatures[date] = value;
      }
      setHistory({days: merged, missing: nextMissing, temperatures: nextTemperatures});
      const lastDate = rows.at(-1)?.date;
      const selectedIndex = lastDate ? merged.findIndex(d => d.date === lastDate) : merged.length - 1;
      setSelected(Math.max(0, selectedIndex));
      const gaps = result.missing ?? [];
      setHistoryNote(gaps.length
        ? (result.warnings?.join(' ') || ('交易日 ' + gaps.join('、') + ' 的涨停统计尚未就绪，已显示其余 ' +
          result.days.length + ' 日，可稍后重试补取。'))
        : '按交易日加载最近 10 个收盘日的涨停统计。');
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
    const rows = M.exportRows(state, demo, days, missing);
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
        <a href="./style.html"><Icon name="style"/>市场风格</a>
        <a href="./radar.html"><Icon name="radar"/>主线雷达</a>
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
        {state && (
          <div id="groups" className="sub" style={{display: 'flex', flexWrap: 'wrap', gap: '4px 22px', margin: '-6px 0 14px'}}>
            <span id="boardGroup">涨停统计：{board ? board.date + ' · 就绪 ' + M.minuteTime(board.timestamp) : '暂无'}</span>
            <span id="marketGroup">全A快照：{market
              ? market.date + (market.calendarVerified === false ? '（日期未核实）' : '') + ' · 就绪 ' + M.snapshotReady(market)
              : '暂无'}</span>
          </div>
        )}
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
          {market && market.calendarVerified !== false &&
            <YesterdayFeedback date={market.date} demo={demo} revision={market.timestamp} />}
          {board && <LimitPools date={board.date} demo={demo} revision={board.timestamp} />}
          {state && <BoardLadder demo={demo} revision={board?.timestamp ?? market?.timestamp} />}
          <div className="detail">
            <Ladder board={board} />
            <TrendChart days={days} missing={missing} temperatures={temperatures} mode={mode} selected={activeIndex}
              historyNote={historyNote} pending={pending}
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
