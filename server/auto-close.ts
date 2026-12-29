import type {AutoCloseStatus, BriefIndex, BriefView} from '../src/shared/brief.ts';
import {closeTime, type Store} from './close-store.ts';
import {closeWindow, maxAttempts} from './close-window.ts';
import {marketBudget, shDate} from './providers.ts';

type Run = NonNullable<AutoCloseStatus['last']>;
interface Sources {
  available: boolean;
  index: () => Promise<BriefIndex>;
  calendar: () => Promise<string[]>;
  capture: (date:string) => Promise<BriefView>;
}

const limit = 120;
const setting = 'auto-close-enabled', record = 'auto-close-last';

// One scheduler per local server, independent of browser tabs. The checkpoint
// precedes both calendar access and every new block of requests.
export function autoClose(files: Store, source: Sources, clock = Date.now) {
  let timer: ReturnType<typeof setInterval> | undefined;
  let job: Promise<void> | undefined;
  let closed = false, running = false;
  const enabled = async () => await files.read(setting) === true;

  async function status(): Promise<AutoCloseStatus> {
    const on = await enabled(), last = await files.read<Run>(record);
    const now = clock();
    const next = on && source.available && !running ? closeWindow(now, last).next : null;
    if (last?.phase === 'running' && !running) {
      last.phase = closeWindow(now, last).next === null ? 'failed' : 'retry';
      last.note = '上次归档中断，已预留的请求计入当日上限。';
    }
    return {enabled:on, available:source.available, running, next, limit, last};
  }

  async function perform() {
    if (closed || !source.available || !await enabled()) return;
    const last = await files.read<Run>(record);
    const now = clock(), {date,due} = closeWindow(now,last);
    if (!due || closed) return;
    running = true;
    const prior = last?.date === date ? last : null;
    const run: Run = {date, attempts:(prior?.attempts ?? 0)+1, updated:now, used:prior?.used ?? 0,
      phase:'running', note:'正在核对交易日和收盘数据。'};
    const finish = async (phase:Run['phase'], note:string, snapshotId?:string) => {
      await files.save(record, {...run,phase,note,snapshotId,updated:Math.max(now,clock())});
    };
    const existing = async () => (await source.index()).history.find(s => s.date === date && !s.stock &&
      s.captured >= closeTime(date) && s.captured <= clock() && shDate(s.captured) === date);
    const found = await existing();
    if (found) return finish('manual','已有当日原快照，跳过重复采集。',found.id);
    if (run.used >= limit) return finish('failed','已达到自动归档的当日请求上限。');
    await files.save(record,run);

    let reserved = run.used, checkpoint = Promise.resolve();
    const reserve = async () => {
      if (closed || shDate(clock()) !== date || clock() < now || run.used >= limit)
        throw Object.assign(Error('自动归档已停止。'),{fuyaoCode:4001});
      if (run.used === reserved) {
        const end = Math.min(limit,reserved+10);
        reserved = end;
        const state = {...run,used:end,updated:clock()};
        checkpoint = checkpoint.then(()=>files.save(record,state));
      }
      run.used++;
      await checkpoint;
    };
    try {
      await marketBudget.run(reserve, async () => {
        const days = await source.calendar();
        if (!days.length || days.at(-1)! > date) throw Error('交易日历异常。');
        if (days.at(-1) !== date) return finish('skipped','交易日历未列出当天，已跳过。');
        // A manual sync might have finished during the calendar request.
        const saved = await existing();
        if (saved) return finish('manual','已有当日原快照，跳过重复采集。',saved.id);
        if (closed || clock() < now || shDate(clock()) !== date) throw Error('归档窗口已变化。');
        const {snapshot:s} = await source.capture(date);
        if (s.events || s.date !== date || s.captured < closeTime(date) || s.captured > clock() || shDate(s.captured) !== date)
          throw Error('收盘时点不符。');
        const warnings = s.warnings.length ? '有 ' + s.warnings.length + ' 项数据提示，请查看快照。' : '';
        return finish('saved','已保存收盘快照。' + warnings,s.id);
      });
    } catch (error) {
      const code = (error as {fuyaoCode?:number})?.fuyaoCode;
      if (run.used >= limit) return finish('failed','已达到自动归档的当日请求上限。');
      if (code === 2001 || code === 2003 || code === 4001)
        return finish('failed','行情授权或额度受限，今天停止自动重试。');
      const retry = run.attempts < maxAttempts && shDate(clock()) === date &&
        closeWindow(clock(),{...run,phase:'retry',updated:clock()}).next !== null;
      await finish(retry ? 'retry' : 'failed', retry ? '收盘数据未就绪或采集失败，稍后重试。' : '归档未完成，今天停止自动重试。');
    }
  }
  function tick() {
    return job ??= perform().finally(()=>{job=undefined; running=false;});
  }
  const launch = () => void tick().catch(()=>console.warn('自动收盘归档失败，请检查本机存档权限。'));
  return {
    status, tick,
    async change(value:boolean) {
      if (value && !source.available) throw Error('请先在本机配置同花顺密钥并重启服务。');
      await files.save(setting,value);
      if (value && timer) launch();
      return status();
    },
    start() {
      if (timer || !source.available || closed) return;
      timer = setInterval(launch, 60000);
      timer.unref();
      launch();
    },
    stop() {
      closed = true;
      clearInterval(timer);
    }
  };
}
