import {apiHeaders} from '../lib/access.ts';
import {useEffect, useMemo, useState} from 'react';
import * as Rotation from '../shared/rotation.ts';
import * as Volume from '../shared/volume.ts';
import type {MarketData, Snapshot, Span} from '../shared/types.ts';
import {QuadrantChart} from './rotation/QuadrantChart.tsx';
import {Chip, paletteStyle} from './Chip.tsx';
import {Icon} from './Icon.tsx';
import {codeText, pct, previousLabel, signed} from '../lib/format.ts';
import '../styles/concept-rotation.css';

const endpoint = '/api/radar/rotation?codes=';
const spans: Span[] = [5, 10, 20];
const minSamples = Rotation.historySize + 1;

interface Props {
  codes: string[];
  examples?: boolean;
  onClose?: () => void;
}

type State =
  | {status: 'idle' | 'loading'}
  | {status: 'error'; message: string}
  | {status: 'ready'; data: MarketData};

const validCode = (code: string) => /^ti\d{6}$/.test(code);

function parseMarket(body: unknown, codes: string[]): MarketData {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error('自选概念日线格式异常。');
  const raw = body as Record<string, unknown>;
  const rawDates = raw.dates;
  if (!Array.isArray(rawDates)) throw Error('自选概念日线日期格式异常。');
  const dates: string[] = [];
  for (const [i, day] of rawDates.entries()) {
    if (typeof day !== 'string' || !Rotation.validDate(day) || (i > 0 && day <= dates[i - 1]))
      throw Error('自选概念日线日期格式异常。');
    dates.push(day);
  }
  if (dates.length < minSamples)
    throw Error('自选概念日线样本不足，至少需要 ' + minSamples + ' 个交易日，当前仅有 ' + dates.length + ' 个。');

  const rawNames = raw.sectorNames;
  if (!rawNames || typeof rawNames !== 'object' || Array.isArray(rawNames))
    throw Error('自选概念名称缺失。');
  const names = rawNames as Record<string, unknown>;
  const nameKeys = Object.keys(names);
  if (nameKeys.length !== codes.length || codes.some(code => !Object.hasOwn(names, code)) ||
      nameKeys.some(code => !codes.includes(code)))
    throw Error('返回的概念代码与自选不符。');
  const sectorNames: Record<string, string> = {};
  for (const code of codes) {
    const name = names[code];
    if (!validCode(code) || typeof name !== 'string' || !name.trim())
      throw Error('自选概念名称或代码异常。');
    sectorNames[code] = name.trim();
  }

  const rawPrices = raw.prices;
  if (!rawPrices || typeof rawPrices !== 'object' || Array.isArray(rawPrices))
    throw Error('自选概念日线格式异常。');
  const priceMap = rawPrices as Record<string, unknown>;
  const allowed = new Set([Rotation.baseCode, ...codes]);
  if (!Object.hasOwn(priceMap, Rotation.baseCode)) throw Error('缺少沪深300基准日线。');
  if (codes.some(code => !Object.hasOwn(priceMap, code)) ||
      Object.keys(priceMap).some(code => !allowed.has(code)))
    throw Error('返回的日线代码与自选不符。');
  const prices: Record<string, (number | null)[]> = {};
  for (const [code, series] of Object.entries(priceMap)) {
    if (!Array.isArray(series) || series.length !== dates.length ||
        series.some(v => v !== null && !(typeof v === 'number' && Number.isFinite(v) && v > 0)))
      throw Error('日线收盘价异常：' + (sectorNames[code] ?? Rotation.names[code] ?? code));
    prices[code] = series as (number | null)[];
  }

  let turnovers: Record<string, (number | null)[]> | undefined;
  const rawTurnovers = raw.turnovers;
  if (rawTurnovers !== undefined) {
    if (!rawTurnovers || typeof rawTurnovers !== 'object' || Array.isArray(rawTurnovers))
      throw Error('自选概念成交额格式异常。');
    const aligned: Record<string, (number | null)[]> = {};
    let any = false;
    for (const [code, series] of Object.entries(rawTurnovers as Record<string, unknown>)) {
      if (!Object.hasOwn(prices, code)) throw Error('成交额代码与自选不符。');
      if (!Array.isArray(series) || series.length !== dates.length ||
          series.some(v => v !== null && !(typeof v === 'number' && Number.isFinite(v) && v >= 0)))
        throw Error('自选概念成交额数据异常。');
      aligned[code] = series as (number | null)[];
      if (aligned[code].some(v => v !== null)) any = true;
    }
    if (any) turnovers = aligned;
  }

  const data: MarketData = {dates, prices, sectorNames};
  data.calendarVerified = raw.calendarVerified === true;
  if (typeof raw.expectedDate === 'string' && Rotation.validDate(raw.expectedDate)) data.expectedDate = raw.expectedDate;
  if (turnovers) data.turnovers = turnovers;
  return data;
}

function messageOf(error: unknown, aborted: boolean): string {
  if (aborted) return '行情请求超时。';
  const message = error instanceof Error ? error.message : '';
  return /^[一-鿿]/.test(message) ? message : '无法访问行情服务，请检查本地服务。';
}

export function ConceptRotation({codes, examples = false, onClose}: Props) {
  const [state, setState] = useState<State>({status: 'idle'});
  const [attempt, setAttempt] = useState(0);
  const [span, setSpan] = useState<Span>(5);
  const [t, setT] = useState<number | null>(null);
  const [trace, setTrace] = useState(true);
  const [useBubbles, setUseBubbles] = useState(false);
  const [filter, setFilter] = useState<number | null>(null);
  const [focusCode, setFocusCode] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const codesKey = codes.join(',');

  useEffect(() => {
    if (examples || !codesKey) {
      setState({status: 'idle'});
      return;
    }
    const requested = codesKey.split(',');
    if (requested.length > 9 || new Set(requested).size !== requested.length ||
        requested.some(code => !validCode(code))) {
      setState({status: 'error', message: '自选概念代码无效，请重新选择。'});
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 75000);
    let active = true;
    setState({status: 'loading'});
    setT(null);
    setSelected(null);
    setFilter(null);
    setFocusCode(null);
    async function load() {
      try {
        const response = await fetch(endpoint + codesKey, {
          method: 'POST', headers: apiHeaders(), signal: controller.signal
        });
        const body = await response.json().catch(() => null);
        if (!response.ok) throw Error(typeof body?.error === 'string' && body.error ? body.error : '行情请求失败。');
        const data = parseMarket(body, requested);
        if (active) setState({status: 'ready', data});
      } catch (error) {
        if (!active) return;
        setState({status: 'error', message: messageOf(error, controller.signal.aborted)});
      } finally {
        clearTimeout(timer);
      }
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, codesKey, examples]);

  const data = state.status === 'ready' ? state.data : null;
  const lastIndex = data ? data.dates.length - 1 : 0;
  const tIndex = data ? (t !== null && t >= Rotation.historySize && t <= lastIndex ? t : lastIndex) : 0;
  const snap = useMemo<Snapshot | null>(() => {
    if (!data) return null;
    try {
      return Rotation.snapshot(data, Rotation.baseCode, tIndex, span);
    } catch {
      return null;
    }
  }, [data, tIndex, span]);

  if (examples) return null;

  const hasAmounts = !!snap?.rows.some(row => row.turnover != null);
  const bubbles = useBubbles && hasAmounts;
  const detail = snap && selected ? snap.rows.find(row => row.code === selected) ?? null : null;
  const missingSelected = snap && selected ? snap.missing.find(item => item.code === selected) : undefined;

  return (
    <section className="card cr-card" aria-label="自选概念独立轮动象限">
      <div className="cr-head">
        <div>
          <h2>自选概念独立轮动象限</h2>
          <small>沪深300基准 · 数据以真实收盘日为准 · 仅实盘自选可用</small>
        </div>
        {onClose && <button type="button" className="cr-close" onClick={onClose}>收起</button>}
      </div>
      {state.status === 'loading' && <p className="cr-status" role="status">正在获取自选概念日线…</p>}
      {state.status === 'error' && <p className="cr-error" role="alert">{state.message}{' '}
        <button type="button" className="radar-link" onClick={() => setAttempt(n => n + 1)}>重试</button>
      </p>}
      {!data && state.status !== 'loading' && state.status !== 'error' &&
        <p className="cr-status" role="status">请先在自选概念中添加至少一个概念。</p>}
      {data && (!snap
        ? <p className="cr-warning" role="alert">所选日期样本不足，无法计算自选概念象限。</p>
        : <>
          <div className="cr-controls">
            <span className="cr-base">基准 <b>{Rotation.indices[Rotation.baseCode]}</b></span>
            <div className="segments" role="group" aria-label="对比周期">
              {spans.map(v => (
                <button key={v} type="button" data-span={v} className={v === span ? 'active' : ''}
                  aria-pressed={v === span} title="仅改变比较日，横轴固定 20 日，纵轴固定 5 日"
                  onClick={() => setSpan(v)}>对比 {v} 日前</button>
              ))}
            </div>
            <label className="cr-dates">
              <Icon name="calendar"/>
              <span>{snap.date}</span>
              <Icon name="down"/>
              <select aria-label="选择交易日" value={tIndex} onChange={e => setT(Number(e.target.value))}>
                {data.dates.map((day, i) => i >= Rotation.historySize
                  ? <option key={day} value={i}>{day}</option> : null).reverse()}
              </select>
            </label>
            <div className="chart-tools">
              {hasAmounts && (
                <label className="toggle">
                  <input type="checkbox" id="cr-bubbles" checked={bubbles}
                    onChange={e => setUseBubbles(e.target.checked)}/>
                  <span></span>量价气泡
                </label>
              )}
              <label className="toggle">
                <input type="checkbox" id="cr-trace" checked={trace}
                  onChange={e => setTrace(e.target.checked)}/>
                <span></span>轮动轨迹
              </label>
            </div>
          </div>
          <p className="cr-sub">{snap.earlier} → {snap.date} · {snap.rows.length} 个自选概念可比较 ·
            对比 {span} 日前 · 数据截至 {data.dates.at(-1)}
            {!data.calendarVerified ? ' · 交易日历未核验' : data.expectedDate && data.expectedDate !== data.dates.at(-1)
              ? ' · ' + data.expectedDate + ' 日线尚未就绪' : ''}</p>
          {snap.missing.length > 0 && (
            <p className="cr-warning" role="status">
              {snap.missing.length} 个自选概念因缺少收盘价未参与比较：
              {snap.missing.map(item => item.name + '（' + item.dates.join('、') + '）').join('；')}
            </p>
          )}
          {snap.rows.length === 0
            ? <p className="cr-warning" role="status">所选日期样本不足，没有可计算的自选概念。</p>
            : <>
              <QuadrantChart snap={snap} span={span} trace={trace} bubbles={bubbles} filter={filter}
                focusCode={focusCode} onFocusCode={setFocusCode} onSelect={code => setSelected(code)}/>
              <div className="summary cr-summary" aria-label="按象限筛选自选概念">
                {Rotation.groups.map((name, q) => (
                  <button key={q} type="button" style={paletteStyle(q)} className={q === filter ? 'active' : ''}
                    aria-pressed={q === filter} data-q={q} title={'筛选' + name + '概念，再次点击清除'}
                    onClick={() => setFilter(filter === q ? null : q)}>
                    <span className="dot"></span><b>{name}</b><strong>{snap.current[q]}</strong>
                    <small>{previousLabel[span]} {snap.past[q]}</small>
                  </button>
                ))}
              </div>
              {detail && (
                <div className="cr-detail" role="region" aria-label="自选概念详情" data-code={detail.code}>
                  <div className="item-head">
                    <strong>{detail.name} · {codeText(detail.code)}</strong><Chip q={detail.q}/>
                  </div>
                  <div className="cr-grid">
                    <div><span>当前象限</span><b>{Rotation.groups[detail.q]}</b></div>
                    <div><span>相对强度偏离</span><b>{pct(detail.x)}</b></div>
                    <div><span>相对动量</span><b>{signed(detail.y)} 个百分点</b></div>
                    <div><span>对比象限（{previousLabel[span]}）</span><b>{Rotation.groups[detail.prev.q]}</b></div>
                    <div><span>连续天数</span><b>连续 {detail.streak} 个交易日</b></div>
                    <div><span>最近进入</span><b>{detail.entered}</b></div>
                    <div><span>区间往返 / 切换</span><b>{detail.roundTrips} 次 / {detail.switches} 次</b></div>
                    <div><span>当日成交额</span><b>{Volume.formatTurnover(detail.turnover)}</b></div>
                    <div><span>20 日额比</span><b>{Volume.formatAmountRatio(detail.amountRatio)}</b></div>
                    <div><span>近 5 日成交额变化</span><b>{Volume.formatAmountChange(detail.amountChange)}</b></div>
                    <div><span>量价信号</span><b>{detail.volumeSignal ?? Volume.emptyText}</b></div>
                  </div>
                  <p className="cr-note">相对强度与动量使用截至 {snap.date} 的收盘价；对比日为 {snap.earlier}。
                    成交额缺失时显示 —。</p>
                </div>
              )}
              {!detail && selected && missingSelected && (
                <p className="cr-warning" role="status">
                  {missingSelected.name} 在所选日期缺少收盘价，未参与比较。
                </p>
              )}
            </>}
          <p className="cr-note">仅使用自选概念与沪深300基准，不混入行业或全市场榜单，历史日期按所选交易日重新计算。
            {!data.turnovers && '当前数据未包含成交额，相关字段留空，不填补。'}</p>
        </>)}
    </section>
  );
}
