import {apiHeaders, access} from '../lib/access.ts';
import {useEffect, useState} from 'react';
import {TopBar} from '../components/TopBar.tsx';
import {Icon} from '../components/Icon.tsx';
import {Modal} from '../components/Modal.tsx';
import {BriefCycle} from '../components/BriefCycle.tsx';
import {BriefThemes} from '../components/BriefThemes.tsx';
import {BriefEvents, stamp} from '../components/BriefEvents.tsx';
import {areas, type BriefIndex, type BriefView, type Area} from '../shared/brief.ts';

const sections = Object.keys(areas) as Area[];
const channel = (m: string) => m.startsWith('https://') ? m.slice(8) :
  m.includes('/') ? 'Claude Code · ' + m : 'DeepSeek 官方 · ' + m;
const message = (e: unknown) => e instanceof Error && /^[一-鿿A-Z]/.test(e.message) ? e.message : '本地服务未响应，请重试。';

async function query<T>(path: string, params?: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const res = await fetch('/api/brief/' + path + (params ? '?' + new URLSearchParams(params) : ''), {
    method: 'POST', headers: apiHeaders(), signal: signal ?? AbortSignal.timeout(180000)
  });
  const body = await res.json();
  if (!res.ok) throw Error(body.error || '读取失败，请稍后重试。');
  return body;
}

export function BriefPage() {
  const online = access.mode === 'public' ? access : null;
  const [index, setIndex] = useState<BriefIndex>({models: [], history: []});
  const [view, setView] = useState<BriefView>();
  const [version, setVersion] = useState('');
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState('index');
  const [error, setError] = useState('');
  const [checkNote, setCheckNote] = useState('');
  const [modal, setModal] = useState<'source' | 'help'>();
  const snap = view?.snapshot, reports = view?.reports ?? [], check = view?.check;
  const report = reports.find(r => r.id === version) ?? reports[0];
  const existing = reports.find(r => r.model === model);
  const working = !!busy;
  useEffect(() => {
    const ctrl = new AbortController();
    async function open() {
      const data = await query<BriefIndex>('index', undefined, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setIndex(data);
      setModel(data.models[0] ?? '');
      if (data.history.length) {
        const latest = await query<BriefView>('view', {id: data.history[0].id}, ctrl.signal);
        if (!ctrl.signal.aborted) setView(latest);
      }
    }
    open().catch(e => { if (!ctrl.signal.aborted) setError(message(e)); })
      .finally(() => { if (!ctrl.signal.aborted) setBusy(''); });
    return () => ctrl.abort();
  }, []);

  async function run(path: 'view' | 'snapshot' | 'generate' | 'check' | 'events', id = snap?.id ?? '', again = false, code = '') {
    if (working) return;
    setError('');
    setCheckNote('');
    setBusy(path);
    try {
      const data = await query<BriefView>(path, path === 'snapshot' ? undefined : path === 'generate'
        ? {id, model, again: again ? '1' : '0'} : path === 'events' ? {id, code} : {id});
      setView(data);
      if (path === 'generate') setVersion(data.reports.find(r => r.model === model)?.id ?? '');
      else if (path !== 'check') setVersion('');
      if (path === 'snapshot' || path === 'events') {
        const updated = await query<BriefIndex>('index');
        setIndex(updated);
        if (!updated.models.includes(model)) setModel(updated.models[0] ?? '');
      }
    } catch (e) {
      if (path === 'check') setCheckNote(message(e));
      else setError(message(e));
    }
    finally { setBusy(''); }
  }

  return <>
    <TopBar live={!!snap} feedName={online ? '个人存档' : '本机存档'} sourceLabel="查看存档说明" onHelp={() => setModal('help')} onSource={() => setModal('source')}>
      <a href="./index.html"><Icon name="grid"/>行业轮动</a>
      <a href="./index.html#rows"><Icon name="list"/>行业明细</a>
      <a href="./style.html"><Icon name="style"/>市场风格</a>
      <a href="./radar.html"><Icon name="radar"/>主线雷达</a>
      <a href="./sentiment.html"><Icon name="activity"/>市场情绪</a>
    </TopBar>
    <main className="wrap brief">
      <section className="headline">
        <div><h1>收盘研判</h1><p>{snap ? '交易日 ' + snap.date + '　·　保存于 ' + stamp(snap.captured) + ' 北京时间' : '从最近一个已收盘的交易日开始复盘'}</p></div>
        <div className="bf-actions">
          {!!index.history.length && <select aria-label="历史快照" value={snap?.id ?? ''} disabled={working} onChange={e => void run('view', e.target.value)}>
            {index.history.map(s => <option key={s.id} value={s.id}>{s.date} · {s.stock ? s.stock + ' · ' : ''}{stamp(s.captured).slice(11)} · {s.id.slice(0, 6)}</option>)}
          </select>}
          <button className="primary" disabled={working || online?.market === false} onClick={() => void run('snapshot')}><Icon name="download"/>同步收盘快照</button>
        </div>
      </section>
      {error && <p className="bf-notice" role="alert">{error}{snap && ' 当前仍显示已保存的记录。'}</p>}
      {working && <p className="bf-notice bf-info" role="status">{{snapshot: '正在核对收盘行情并补取周期统计，首次同步可能需要约一分钟…', generate: '正在生成研判并逐条校验证据…',
        events: '正在核对事件来源和发布时间…', check: '正在核对下一交易日收盘价…', index: '正在读取存档…', view: '正在读取快照…'}[busy]}</p>}
      {!snap && !working && <section className="card bf-empty">
        <h2>先看收盘数据，再决定是否生成研判</h2>
        <p>同步会在{online ? '个人存档中' : '本机'}保存收盘快照和近 30 个交易日的周期候选。首次最多额外查询 30 日涨停统计，消耗同花顺额度。</p>
        <p>主线跟踪最多 6 组题材，按需查询概念日线和当日成分。连续两个交易日有同一概念的收盘雷达记录后，才会判断阶段。</p>
        <p>只有点击生成按钮才会调用模型。</p>
        <div>{sections.map((a, i) => <div key={a}><b>0{i + 1}</b>{areas[a]}</div>)}</div>
      </section>}
      {snap && <>
        <section className="card bf-tools">
          <div className="bf-actions">
            <select aria-label="模型渠道" value={model} disabled={working || !index.models.length} onChange={e => setModel(e.target.value)}>
              {online && !index.models.length && <option value="">未配置 AI 密钥</option>}
              {index.models.map(m => <option key={m} value={m}>{channel(m)}</option>)}
            </select>
            {existing && report?.id !== existing.id && <button className="inline" onClick={() => setVersion(existing.id)}>查看此模型已有研判</button>}
            <button className="primary" disabled={working || !model} onClick={() => void run('generate', snap.id, !!existing)}>
              {existing ? '重新生成并保留旧版' : '生成 AI 研判'}</button>
            {!!reports.length && <select aria-label="研判版本" value={report.id} disabled={working} onChange={e => setVersion(e.target.value)}>
              {reports.map((r, i) => <option key={r.id} value={r.id}>第 {reports.length - i} 版 · {stamp(r.generated)}</option>)}
            </select>}
          </div>
          <p>生成会将日期、指标摘要{snap.events && '、个股代码及事件摘要'}和缺失提示发送给所选模型，可能产生费用。解读仅供复盘，需核对原始证据。</p>
          <p>快照 {snap.id.slice(0, 8)} · 规则 {snap.rules} · {report ? channel(report.model) + ' · ' + report.prompt : '仅展示本地指标'}</p>
        </section>
        {!!snap.warnings.length && <details className="bf-notice" open>
          <summary>数据提示 · {snap.warnings.length} 项</summary>{snap.warnings.map(w => <p key={w}>{online ? w.replace(/^本机无/, '个人存档中无') : w}</p>)}
        </details>}
        <BriefEvents key={'events-' + snap.id} snap={snap} busy={working} canQuery={online?.market !== false}
          finding={report?.findings.find(f => f.area === 'events')}
          onQuery={code => void run('events', snap.id, false, code)} onOriginal={id => void run('view', id)}/>
        <BriefCycle key={snap.id} snap={snap}/>
        <BriefThemes key={'themes-' + snap.id} snap={snap}/>
        <div className="bf-layout">
          <div className="bf-list">{sections.filter(area => area !== 'events').map((area, i) => {
            const finding = report?.findings.find(f => f.area === area);
            const items = snap.evidence.filter(e => e.area === area);
            return <section className="card bf-group" key={area}>
              <h2><span>0{i + 1}</span>{areas[area]}</h2>
              {finding && <div className="bf-finding">{finding.text}{finding.refs.map(id =>
                <a key={id} href={'#e-' + id} aria-label={'查看证据 ' + id}>{id}</a>)}</div>}
              {!items.length && <p>没有可核实的收盘样本。</p>}
              {items.map(e => <div className="bf-item" id={'e-' + e.id} key={e.id} tabIndex={-1}>
                <b>{e.id}</b><div><strong>{e.label}</strong><span>{e.value}</span><p>{e.detail}</p><small>{e.source}</small></div>
              </div>)}
            </section>;
          })}</div>
          <aside className="card bf-check"><h2>次日核验</h2>
            <p>下一交易日收盘后，核对近 5 日涨幅差是否仍为同一方向。持平或反向视为未满足，缺价单列。</p>
            {check && <p>核验交易日 {check.date}</p>}
            {!snap.watches.length && <p>没有方向明确的可核验条件。</p>}
            {snap.watches.map((watch, i) => {
              const result = check?.results[i];
              return <div key={watch.evidence}><a href={'#e-' + watch.evidence}>{watch.label}</a>
                <p>{!result ? '待验证' : result.met === null ? '数据不足' : (result.met ? '已满足' : '未满足') + ' · ' + result.gap?.toFixed(2) + ' 个百分点'}</p></div>;
            })}
            {!!snap.watches.length && (!check || check.results.some(r => r.met === null)) &&
              <button className="inline" disabled={working || online?.market === false} onClick={() => void run('check')}>核验下一交易日</button>}
            {checkNote && <p role="status">{checkNote}</p>}
          </aside>
        </div>
      </>}
    </main>
    {modal && <Modal open title={modal === 'source' ? '存档与模型' : '指标说明'} onClose={() => setModal(undefined)}>
      {modal === 'source' ? online ? <p>个人存档保存在服务器，绑定当前浏览器。清除站点数据或退出此设备后将失去访问权限。同步使用自己的同花顺密钥，手动生成才使用自己的 AI 密钥。</p> : <p>本机 .jianwei 目录保存快照和历史版本。同步只读取行情，生成才调用模型。使用已配置的 Claude Code，或在服务端配置 DEEPSEEK_API_KEY 并重启以启用官方接口。</p>
        : <>
          <p>周期候选由本地规则按沪深300涨跌、封板家数和封板率计算。点击日期查看依据、反例和缺项。市场广度只用当日核实过的收盘存档。</p>
          <p>风格对照显示近 5 日和 20 日涨幅差。双方均下跌时，领先方跌幅较小。高位退潮跟踪最高连板变化，与整体周期单独判断。</p>
          <p>主线按涨停股重合度归并。近 5 日逐日比较核心概念的涨停梯队、封板率、量价和成分上涨占比，缺档时不跨日推断。点击关联行业会在轮动页按快照日期定位，缺少本机日线时会尝试同步。</p>
          <p>温度按上涨占比和封板率分别加权六成和四成。主线按池内涨停家数筛选。轮动相对沪深300比较，对比日为五个交易日前。次日条件由本地规则保存，结果不代表预测概率。</p>
        </>}
    </Modal>}
  </>;
}
