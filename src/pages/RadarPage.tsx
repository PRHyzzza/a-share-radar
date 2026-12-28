import {apiHeaders} from '../lib/access.ts';
import {useEffect, useRef, useState} from 'react';
import {useMarketLoad} from '../lib/useMarketLoad.ts';
import {TopBar} from '../components/TopBar.tsx';
import {Icon} from '../components/Icon.tsx';
import {Modal} from '../components/Modal.tsx';
import {ConceptPicker} from '../components/ConceptPicker.tsx';
import {RadarTable} from '../components/RadarTable.tsx';
import {RadarDetail} from '../components/RadarDetail.tsx';
import {RadarThemes} from '../components/ThemeGroups.tsx';
import {demoMetrics, demoRadar} from '../lib/radar-demo.ts';
import type {RadarMetric, RadarPayload, SectorKind, SectorRef} from '../shared/radar.ts';
import {validDate} from '../shared/rotation.ts';

async function request(path = '') {
  const response = await fetch('/api/radar' + path, {
    method: 'POST', headers: apiHeaders(), signal: AbortSignal.timeout(75000)
  });
  const result = await response.json();
  if (!response.ok) throw Error(result?.error || '同步失败，请稍后重试。');
  return result;
}

function message(error: unknown) {
  return error instanceof Error && /^[一-鿿]/.test(error.message) ? error.message : '无法读取数据，请检查本地服务。';
}

function Board({data, live}: {data: RadarPayload; live: boolean}) {
  const [kind, setKind] = useState<SectorKind>('industry');
  const [sector, setSector] = useState<SectorRef | null>(null);
  const [metrics, setMetrics] = useState<Record<string, RadarMetric>>(live ? {} : demoMetrics);
  const pending = useRef(new Set<string>());
  const [loading, setLoading] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const {dailyDate} = data;
  const ranked = data.rows.filter(r => r.kind === kind).sort((a, b) =>
    b.up.length - a.up.length || b.broken.length - a.broken.length || a.code.localeCompare(b.code));
  const top = ranked.slice(0, 9).map(r => r.code);
  const loaded = ranked.filter(r => metrics[r.code]).length;

  async function load(codes: string[]) {
    const batch = codes.filter(code => !metrics[code] && !pending.current.has(code));
    if (!live || !dailyDate || !batch.length) return;
    for (const code of batch) pending.current.add(code);
    setLoading([...pending.current]);
    setErrors(old => Object.fromEntries(Object.entries(old).filter(([code]) => !batch.includes(code))));
    try {
      const result: RadarMetric[] = await request('/metrics?' + new URLSearchParams({date: dailyDate, codes: batch.join(',')}));
      if (!Array.isArray(result) || batch.length !== result.length || !batch.every(code =>
        result.some(r => r?.code === code && r.date === dailyDate))) throw Error('板块日线日期或代码不符。');
      setMetrics(old => ({...old, ...Object.fromEntries(result.map(r => [r.code, r]))}));
    } catch (error) {
      setErrors(old => ({...old, ...Object.fromEntries(batch.map(code => [code, message(error)]))}));
    } finally {
      for (const code of batch) pending.current.delete(code);
      setLoading([...pending.current]);
    }
  }
  // Only the leading sectors get automatic quotes. The full concept catalog can contain hundreds of codes.
  useEffect(() => { void load(top); }, [kind]);
  function select(ref: SectorRef) {
    setSector(ref);
    void load([ref.code]);
  }
  const failed = Object.keys(errors);
  return <>
    <section className="radar-summary card" aria-label="个股池概览">
      <div><span>涨停个股</span><b>{data.up.length}</b></div>
      <div><span>炸板个股</span><b>{data.broken.length}</b></div>
      <div><span>个股池封板率</span><b>{!data.up.length && !data.broken.length ? '—' :
        (100 * data.up.length / (data.up.length + data.broken.length)).toFixed(1) + '%'}</b></div>
      <div><span>涉及行业</span><b>{data.rows.filter(r => r.kind === 'industry').length}</b></div>
      <div><span>涉及概念</span><b>{data.rows.filter(r => r.kind === 'cn_concept').length}</b></div>
    </section>
    {data.warnings.map(w => <p className="radar-warning" key={w}>{w}</p>)}
    <RadarThemes data={data}/>
    <div className="radar-toolbar">
      <div className="segments" aria-label="板块类型">
        <button className={kind === 'industry' ? 'active' : ''} aria-pressed={kind === 'industry'}
          onClick={() => setKind('industry')}>行业涨停分布</button>
        <button className={kind === 'cn_concept' ? 'active' : ''} aria-pressed={kind === 'cn_concept'}
          onClick={() => setKind('cn_concept')}>概念板块</button>
      </div>
      <span>{dailyDate ? '指数日线 ' + dailyDate + ' · 已载入 ' + loaded + '/' + ranked.length : '无已核实的收盘日'}
        {loading.length ? ' · 加载中…' : ''}</span>
    </div>
    <div hidden={kind !== 'cn_concept'}>
      <ConceptPicker examples={live ? undefined : data.rows.filter(r => r.kind === 'cn_concept')}
        onSelect={select} onLoad={load}/>
    </div>
    {failed.length > 0 && <p role="alert" className="radar-warning">{errors[failed[0]]}
      <button onClick={() => load(failed.slice(0, 9))}>重试日线</button></p>}
    <RadarTable key={kind} data={data} kind={kind} metrics={metrics} selected={sector?.code ?? null} onSelect={select}/>
    {sector && <Modal open title={sector.name} onClose={() => setSector(null)}>
      <RadarDetail data={data} live={live} sector={sector} metric={metrics[sector.code]}
        pending={loading.includes(sector.code)} error={errors[sector.code]} retry={() => load([sector.code])}/>
    </Modal>}
  </>;
}

async function latestRadar(): Promise<RadarPayload> {
  const result: RadarPayload = await request();
  if (!validDate(result?.date) || !Array.isArray(result.rows) || !Array.isArray(result.up) ||
    !Array.isArray(result.broken) || !Array.isArray(result.warnings) || !result.unmatched ||
    (result.previous && (!validDate(result.previous) || result.previous >= result.date)) ||
    (result.dailyDate && (!validDate(result.dailyDate) || result.dailyDate > result.date)))
    throw Error('主线数据格式或日期异常。');
  return result;
}

export function RadarPage() {
  const {data, revision, error, busy, refresh, replace} = useMarketLoad(latestRadar);
  const [dialog, setDialog] = useState<'help' | 'source' | null>(null);
  const live = !!data && data !== demoRadar;
  function sync() { setDialog(null); void refresh(); }
  function showDemo() { setDialog(null); replace(demoRadar); }
  return <>
    <TopBar live={live} feedName={data === demoRadar ? '示例数据' : '同花顺'} onHelp={() => setDialog('help')} onSource={() => setDialog('source')}>
      <a href="./index.html"><Icon name="grid"/>行业轮动</a>
      <a href="./index.html#rows"><Icon name="list"/>行业明细</a>
      <a href="./style.html"><Icon name="style"/>市场风格</a>
      <a className="active" href="./radar.html" aria-current="page"><Icon name="radar"/>主线雷达</a>
      <a href="./sentiment.html"><Icon name="activity"/>市场情绪</a>
    </TopBar>
    <main className="wrap radar-page">
      <section className="headline">
        <div><h1>主线雷达</h1>{data && <p>{live ? '同花顺个股池' : '模拟数据'} · {data.date}
          {data.previous && ' · 对比 ' + data.previous}</p>}</div>
        <button className="primary" disabled={busy} onClick={sync}><Icon name="refresh"/>
          {busy ? '同步中…' : !data ? '重试' : live ? '刷新行情' : '同步同花顺'}</button>
      </section>
      {error && <p className="radar-warning" role="alert">{error}{data ? ' 保留上次显示的数据。' :
        <button onClick={showDemo}>查看示例</button>}</p>}
      {!data && busy && <p role="status">正在同步同花顺涨停、炸板和板块归属…</p>}
      {data && <Board key={revision} data={data} live={live}/>}
    </main>
    {dialog && <Modal open title={dialog === 'help' ? '指标说明' : '数据来源'} onClose={() => setDialog(null)}>
      {dialog === 'help' ? <>
        <h3>统计范围</h3>
        <p>按涨停和炸板个股池分别统计。封板率为涨停家数除以涨停与炸板家数之和。最高板取涨停股中的最高连续板数。</p>
        <h3>热度变化</h3>
        <p>当日涨停家数减去上一交易日涨停家数。两日均使用查询时的板块归属，未还原历史成分。一股可属于多个概念，板块家数不能直接加总。</p>
        <h3>指数日线</h3>
        <p>仅使用已收盘日线。5日超额为板块指数与沪深300近5个交易日涨幅之差。象限结合20日相对强度与5日超额。成交额变化比较近5日与此前5日合计。</p>
        <p>每类按涨停家数优先加载前9个板块，其他板块点行获取。按超额排序仅比较已载入的有效值。</p>
      </> : <>
        <p>同步将读取同花顺个股池、板块归属和部分指数日线，使用接口额度。概念目录和其他板块日线按需读取。</p>
        <button className="primary" disabled={busy} onClick={sync}>同步同花顺</button>
        <button className="source-item" disabled={busy} onClick={showDemo}>使用示例数据</button>
      </>}
    </Modal>}
  </>;
}
