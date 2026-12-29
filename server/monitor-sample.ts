import {themeClusters} from '../src/shared/theme-clusters.ts';
import {stylePairs} from '../src/shared/style-data.ts';
import {temperatureScore} from '../src/shared/sentiment-stats.ts';
import type {RadarPayload} from '../src/shared/radar.ts';
import type {LimitPoolPayload} from '../src/shared/limit-pools.ts';
import type {SentimentPayload} from '../src/shared/types.ts';
import type {AuctionObservation, MarketObservation, MonitorSlot} from '../src/shared/monitor.ts';
import {closedRadar, closeTime, readyTime} from './close-store.ts';
import {slotBounds} from './monitor-window.ts';
import type {ReadSource} from './brief-snapshot.ts';
import {fuyaoData, type GetJson} from './providers.ts';

const tickers = stylePairs.flatMap(p=>[p.a,p.b]);
export async function liveStyles(key:string, get?:GetJson) {
  const data = await fuyaoData(key,'a-share-index/prices/snapshot',{thscodes:tickers.join(',')},
    '盘中风格', AbortSignal.timeout(12000),get);
  if (!Number.isSafeInteger(data?.timestamp) || !Array.isArray(data.item))
    throw Error('指数快照格式异常。');
  const changes = new Map<string,number|null>();
  for (const row of data.item) {
    if (!tickers.includes(row?.thscode) || changes.has(row.thscode)) throw Error('指数快照代码不符。');
    const pct = row.price_change_ratio_pct;
    const priced = Number.isFinite(row.last_price) && row.last_price > 0 && Number.isFinite(row.prev_price) && row.prev_price > 0;
    changes.set(row.thscode,Number.isFinite(pct) && priced ? pct : null);
  }
  return {timestamp:data.timestamp as number, gaps:stylePairs.map(({a,b})=>{
    const left = changes.get(a), right = changes.get(b);
    return left == null || right == null ? null : left - right;
  })};
}

function leaders(radar:RadarPayload) {
  return themeClusters(radar.rows).groups.filter(g=>g.up.length).slice(0,3);
}

export async function monitorSample(read:ReadSource, slot:MonitorSlot, date:string, previous:string,
  clock=Date.now):Promise<AuctionObservation | MarketObservation> {
  const {start,end} = slotBounds(date,slot);
  const began = clock(), notes:string[] = [], stamps:number[] = [];
  // Every page of a live observation must be ready in this window. Reject even
  // well-formed data carried over by a recently used manual page's cache.
  async function include(times:number[]) {
    if (clock === Date.now) await readyTime(times);
    const now = clock();
    if (!times.length || times.some(ms=>!Number.isSafeInteger(ms) || ms < start || ms > now || ms >= end))
      throw Error('行情尚未在本时段就绪。');
    stamps.push(...times);
  }
  function common() {
    const captured = clock(), latest = stamps.length ? Math.max(...stamps) : null;
    if (began < start || captured < began || (latest !== null && captured < latest) || captured >= end)
      throw Error('采集时段已变化。');
    return {previous,captured,earliest:stamps.length ? Math.min(...stamps) : null,latest,notes};
  }
  if (slot === 'auction') {
    const pool = await read<LimitPoolPayload>('sentiment/pools',{date:previous,kind:'up'});
    const earliest = pool.earliestTimestamp ?? pool.timestamp;
    if (pool.kind !== 'up' || pool.date !== previous || !Number.isSafeInteger(pool.timestamp) ||
        !Number.isSafeInteger(earliest) || earliest < closeTime(previous) || earliest > pool.timestamp ||
        pool.timestamp > clock() || pool.total !== pool.items.length)
      throw Error('上一交易日涨停池未核实。');
    const codes = pool.items.map(s=>s.thscode);
    if (!codes.length) {
      notes.push('上一交易日涨停池为空。');
      return {...common(),kind:'auction',total:0,valid:0,average:null,negative:0,themes:[]};
    }
    const {values,ready} = await read<{values:Map<string,number>;ready:number[]}>('close/auction-now',
      {date,codes:codes.join(',')});
    await include(ready);
    function summary(list:string[]) {
      const rows = list.map(c=>values.get(c)).filter((n):n is number=>Number.isFinite(n));
      return {total:list.length,valid:rows.length,average:rows.length ? rows.reduce((a,b)=>a+b,0)/rows.length : null};
    }
    const stats = summary(codes);
    if (!stats.valid) throw Error('昨日涨停股竞价终态尚无有效成交。');
    if (stats.valid < stats.total) notes.push('部分竞价缺值或未成交，均值只计有效样本。');
    const prior = await read<RadarPayload|null>('saved/radar',{date:previous});
    const themes = closedRadar(prior,previous,clock()) ? leaders(prior).map(g=>({
      name:g.anchor.name,code:g.anchor.code,...summary(g.up)
    })) : [];
    if (!themes.length) notes.push('缺少昨日收盘主线，未用今天的板块归属回填。');
    if (stats.average! < 0) notes.push('昨涨停股平均低开，留意竞价承接。');
    const negative = codes.filter(c=>(values.get(c) ?? NaN) < 0).length;
    return {...common(),kind:'auction',...stats,negative,themes};
  }

  const {market:m,board:b} = await read<SentimentPayload>('sentiment');
  if (!m?.calendarVerified || m.date !== date || !(m.total > 0) || !Number.isFinite(m.median))
    throw Error('当日市场广度尚未就绪。');
  await include([m.earliestTimestamp ?? m.timestamp,m.timestamp,m.latestTimestamp ?? m.timestamp]);
  async function optional<T>(label:string, action:()=>Promise<T>) {
    try { return await action(); }
    catch (e) {
      if ([2001,4001].includes((e as {fuyaoCode:number}).fuyaoCode)) throw e;
      notes.push(label+'缺失或时点不符。');
      return null;
    }
  }
  const board = await optional('涨停统计',async()=>{
    if (!b || b.date !== date) throw Error();
    await include([b.timestamp]);
    return b;
  });
  const styles = await optional('风格快照',async()=>{
    const style = await read<Awaited<ReturnType<typeof liveStyles>>>('close/style-now',{date,slot});
    await include([style.timestamp]);
    if (style.gaps.some(g=>g===null)) notes.push('部分指数缺价，对应风格差留空。');
    return style.gaps;
  }) ?? stylePairs.map(()=>null);
  const leadersNow = await optional('主线雷达',async()=>{
    const radar = await read<RadarPayload>('radar');
    if (radar.date !== date || radar.dailyDate !== previous || radar.ready?.length !== 3) throw Error();
    await include(radar.earliestPool === undefined ? radar.ready : [...radar.ready,radar.earliestPool]);
    const poolSealed = radar.up.length;
    if (board && board.sealed !== poolSealed) notes.push('涨停统计与个股池家数不同，温度用统计口径，主线用去重个股池。');
    else if (radar.warnings.length) notes.push('雷达源有数据提示，主线按个股池去重统计。');
    const themes = leaders(radar).map(g=>({name:g.anchor.name,code:g.anchor.code,sealed:g.up.length,broken:g.broken.length}));
    return {themes,poolSealed};
  });
  return {...common(),kind:'intraday',up:m.up,total:m.total,median:m.median,temperature:temperatureScore(board,m),
    sealed:board?.sealed ?? null,sealRate:board?.sealRate ?? null,styles,
    themes:leadersNow?.themes ?? null,poolSealed:leadersNow?.poolSealed ?? null};
}
