import {monitorLimits,monitorSlots,type MarketObservation,type MonitorStatus,type MonitorSlot} from '../shared/monitor.ts';
import {stylePairs} from '../shared/style-data.ts';
import {stamp} from './BriefEvents.tsx';

const time = (ms:number)=>stamp(ms).slice(11);
const pct = (n:number|null)=>n == null ? '缺数据' : n.toFixed(2)+'%';
const slots = Object.keys(monitorSlots) as MonitorSlot[];

function Market({data,prior}:{data:MarketObservation;prior?:MarketObservation}) {
  const flipped = stylePairs.flatMap(({name},i)=>{
    const a = prior?.styles[i], b = data.styles[i];
    return a != null && b != null && a*b < 0 ? [name] : [];
  });
  const entered = prior?.themes && data.themes ? data.themes.filter(t=>!prior.themes!.some(p=>p.code===t.code)) : [];
  const delta = prior?.temperature != null && data.temperature != null ? data.temperature - prior.temperature : null;
  return <>
    <p>上涨 {data.up} / {data.total}（{pct(100*data.up/data.total)}）　涨幅中位数 {pct(data.median)}　涨停统计 {data.sealed ?? '缺数据'}　去重涨停池 {data.poolSealed ?? '缺数据'}　封板率 {pct(data.sealRate == null ? null : 100*data.sealRate)}　温度 {data.temperature ?? '缺数据'}</p>
    <p>主线前三　{data.themes === null ? '缺数据' : data.themes.length ?
      data.themes.map(t=>t.name+'（涨停 '+t.sealed+' · 炸板 '+t.broken+'）').join('　') : '暂无涨停题材'}</p>
    <p>风格差　{stylePairs.map(({left,right},i)=>{
      const n = data.styles[i];
      return left+' − '+right+' '+(n == null ? '缺数据' : n.toFixed(2)+' 个百分点');
    }).join('　')}</p>
    {prior && <p className="bm-delta">较 {time(prior.captured)}{'　'}
      {delta === null ? '温度不可比' : '温度'+(delta>0?'上升 '+delta:delta<0?'下降 '+(-delta):'持平')}
      {!!entered.length && '　新进前三 '+entered.map(t=>t.name).join('、')}
      {!!flipped.length && '　强弱反转 '+flipped.join('、')}</p>}
    {delta !== null && Math.abs(delta) >= 10 &&
      <p className="bc-alert">情绪温度{delta > 0 ? '升高' : '降低'}至少 10 分，请结合上涨占比与封板率核对。</p>}
  </>;
}

interface Props {
  state:MonitorStatus;
  busy:boolean;
  onChange:(params?:Record<string,string>)=>void;
}

export function BriefMonitor({state,busy,onChange}:Props) {
  const {available,enabled,day,dates,today,running,next} = state;
  const active = [enabled.auction && '盘前', enabled.intraday && '盘中'].filter(Boolean).join('、');
  const label = !available ? '缺少行情密钥' : running ? monitorSlots[running]+'采集中' : active ?
    active+'已开启'+(next ? ' · 今日 '+time(next) : '') : '已关闭';
  return <details className="card bf-auto bm">
    <summary>盘前与盘中监控<span className={active && available ? 'bf-enabled' : ''}>{label}</span></summary>
    <p>仅本机服务运行时采集。北京时间 09:25 至 09:30 查竞价终态，10:00、13:05、14:30 起各采一次，盘中窗口为 10 分钟。错过不补，不调用模型，不计入收盘验证。</p>
    <p>竞价最多 {monitorLimits.auction} 次请求，盘中每个时段最多 {monitorLimits.intraday} 次，含日历、分页和重试。失败后至少间隔 90 秒，时段内最多尝试 2 次。关闭后停止新任务。</p>
    {!available && <p>请先配置本机同花顺密钥并重启服务。</p>}
    <div className="bf-actions">
      {(['auction','intraday'] as const).map(mode=><button className="bf-toggle" key={mode}
        disabled={busy || (!enabled[mode] && !available)} onClick={()=>onChange({mode,enabled:enabled[mode]?'0':'1'})}>
        {enabled[mode]?'关闭':'开启'}{mode==='auction'?'盘前':'盘中'}监控</button>)}
      <button className="inline" disabled={busy} onClick={()=>onChange()}>刷新今日监控</button>
      <select aria-label="监控日期" value={day.date} disabled={busy} onChange={e=>onChange({date:e.target.value})}>
        <option value={today}>今天 · {today}</option>
        {dates.map(d=><option key={d}>{d}</option>)}
      </select>
    </div>
    <div className="bm-slots">{slots.map(slot=>{
      const entry = day.attempts.find(a=>a.slot===slot);
      const s = entry?.sample;
      const last = s && day.attempts.findLast(a=>a.sample?.kind==='intraday' && a.sample.captured < s.captured)?.sample;
      return <section key={slot}>
        <div><strong>{monitorSlots[slot]}</strong><small>{!entry ? '暂无记录' :
          entry.note+' · 第 '+entry.attempts+' 次 · 计入 '+entry.used+' 次请求'}</small></div>
        {s && <>
          <small>{s.earliest !== null && s.latest !== null && <>
            行情就绪 {time(s.earliest)}{s.latest!==s.earliest && '–'+time(s.latest)}　</>}保存于 {time(s.captured)}</small>
          {s.kind==='auction' ? <>
            <p>{s.previous} 涨停股　竞价均值 {pct(s.average)}　有效 {s.valid} / {s.total}　低开 {s.negative} 只</p>
            {!!s.themes.length && <p>昨日主线　{s.themes.map(t=>t.name+' '+pct(t.average)+'（'+t.valid+'/'+t.total+'）').join('　')}</p>}
          </> : <Market data={s} prior={last?.kind==='intraday' ? last : undefined}/>}
          {s.notes.map(n=><p className="bc-alert" key={n}>{n}</p>)}
        </>}
      </section>;
    })}</div>
    <p>主线按涨停股归并，按组内去重涨停数排序。风格差以两指数当日涨跌幅相减，变动只对照当天上一份盘中记录。温度变化达到 10 分时提示。</p>
  </details>;
}
