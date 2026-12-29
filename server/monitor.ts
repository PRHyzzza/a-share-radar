import {monitorLimits,type MonitorStatus,type MonitorDay,type MonitorMode,type MonitorSlot,type MonitorAttempt} from '../src/shared/monitor.ts';
import {validDate} from '../src/shared/rotation.ts';
import {marketBudget,shDate} from './providers.ts';
import {cooldown,monitorWindow,slotBounds} from './monitor-window.ts';
import {monitorSample} from './monitor-sample.ts';
import type {ReadSource} from './brief-snapshot.ts';
import type {Store} from './close-store.ts';
import type {monitorSession} from './market-feed.ts';

const key = (date:string)=>'monitor-'+date;
const setting = (mode:MonitorMode)=>'monitor-enabled-'+mode;
const empty = (date:string):MonitorDay=>({date,blocked:false,attempts:[]});

// A single daily record freezes the four observations separately from every
// snap-*, report-* and check-* file. All writes go through the local atomic store.
export function monitor(files:Store,read:ReadSource,available:boolean,clock=Date.now) {
  let timer:ReturnType<typeof setInterval>|undefined, job:Promise<void>|undefined;
  let running:MonitorSlot|null = null, stopped = false;
  async function settings() {
    return {auction:await files.read(setting('auction')) === true,intraday:await files.read(setting('intraday')) === true};
  }
  async function dates() {
    return (await files.keys()).filter(k=>/^monitor-\d{4}-\d{2}-\d{2}$/.test(k)).map(k=>k.slice(8)).sort().reverse();
  }
  const dayOf = async (date:string)=>await files.read<MonitorDay>(key(date)) ?? empty(date);

  async function status(selected?:string):Promise<MonitorStatus> {
    const enabled = await settings(), saved = await dates();
    const now = clock(), today = shDate(now), current = await dayOf(today);
    const next = available && !running && !(saved[0] > today) ? monitorWindow(now,current,enabled).next : null;
    if (selected && (!validDate(selected) || selected > today)) throw Error('监控日期无效。');
    const day = selected && selected !== today ? await dayOf(selected) : current;
    day.attempts = day.attempts.filter(a=>a.updated <= now && (!a.sample || a.sample.captured <= now));
    for (const a of day.attempts) {
      if (a.phase === 'running' && day.date === today && running === a.slot) continue;
      if (a.phase === 'running' || a.phase === 'retry') {
        const {end} = slotBounds(day.date,a.slot);
        const retry = a.attempts < 2 && Math.max(now,a.updated+cooldown) < end && !day.blocked;
        a.phase = retry ? 'retry' : 'failed';
        a.note = retry ? '尚未完成，开启时将在本时段内重试。' : '本时段未完成，不跨时段补采。';
      }
    }
    return {enabled,available,today,next,running,dates:saved.filter(d=>d<today),day};
  }

  async function perform() {
    if (stopped || !available || !monitorWindow(clock(),null).active) return;
    const enabled = await settings(), now = clock(), date = shDate(now);
    if (!monitorWindow(now,null,enabled).active || (await dates())[0] > date) return;
    const day = await dayOf(date);
    const {active:slot} = monitorWindow(now,day,enabled);
    if (!slot || stopped) return;
    const {end} = slotBounds(date,slot);
    const limit = monitorLimits[slot === 'auction' ? 'auction' : 'intraday'];
    const prev = day.attempts.find(a=>a.slot === slot);
    const entry:MonitorAttempt = {slot,phase:'running',updated:now,attempts:(prev?.attempts ?? 0)+1,
      used:prev?.used ?? 0,note:'正在核对交易日和行情。'};
    day.attempts = [...day.attempts.filter(a=>a.slot !== slot),entry];
    running = slot;
    const checkpoint = async ()=>{
      entry.updated = Math.max(entry.updated,clock());
      await files.save(key(date),day);
    };
    const inTime = ()=>!stopped && clock() >= entry.updated && clock() < end;
    // Charge before network I/O, including paginated calls and transport retries.
    // Serialize writes even if a loader starts several requests in parallel.
    let pending = Promise.resolve();
    function reserve() {
      return pending = pending.then(async()=>{
        if (!inTime() || entry.used >= limit) throw Error('监控已到期或达到限额。');
        entry.used++;
        await checkpoint();
        if (!inTime()) throw Error('监控时段已结束。');
      });
    }
    await checkpoint();
    try {
      await marketBudget.run(reserve,async()=>{
        if (!inTime() || entry.used >= limit) throw Error();
        const session = await read<Awaited<ReturnType<typeof monitorSession>>>('close/monitor-session',{date,slot});
        if (!session.verified || !validDate(session.date) || session.date > date) throw Error();
        if (session.date < date) {
          day.blocked = true;
          entry.phase = 'failed';
          entry.note = '日历未列出今天，已跳过全天监控。';
          return;
        }
        if (!session.previous || !validDate(session.previous) || session.previous >= date || !inTime()) throw Error();
        const sample = await monitorSample(read,slot,date,session.previous,clock);
        if (!inTime() || sample.captured < now || sample.captured > clock()) throw Error();
        entry.sample = sample;
        entry.phase = 'saved';
        entry.note = '已保存';
      });
    } catch (e) {
      const code = (e as {fuyaoCode?:number})?.fuyaoCode;
      entry.phase = 'failed';
      if (entry.used >= limit) entry.note = '本时段请求额度已用完。';
      else if (code === 2001 || code === 4001) {
        day.blocked = true;
        entry.note = '行情密钥或调用额度受限，今天停止监控。';
      } else if (code === 2003) entry.note = '行情权限不足，本时段停止。';
      else if (entry.attempts < 2 && inTime() && clock()+cooldown < end) {
        entry.phase = 'retry';
        entry.note = '数据尚未就绪，稍后重试。';
      } else entry.note = '时段已结束或行情不可用，未保存快照。';
    }
    await checkpoint();
  }
  function tick() {
    return job ??= perform().finally(()=>{running=null;job=undefined;});
  }
  const launch = ()=>void tick().catch(()=>console.warn('盘前盘中监控失败，请检查本机存档权限。'));
  return {
    status,tick,
    async change(mode:MonitorMode,on:boolean) {
      if (on && !available) throw Error('请先配置同花顺密钥并重启本机服务。');
      await files.save(setting(mode),on);
      if (on && timer) launch();
      return status();
    },
    start() {
      if (timer || stopped || !available) return;
      timer = setInterval(launch,30000);
      timer.unref();
      launch();
    },
    stop() {
      stopped=true;
      clearInterval(timer);
    }
  };
}
