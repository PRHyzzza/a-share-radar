import test from 'node:test';
import assert from 'node:assert/strict';
import {liveStyles,monitorSample} from '../../server/monitor-sample.ts';
import {auctions} from '../../server/feedback.ts';
import {monitorSession} from '../../server/market-feed.ts';
import {stylePairs} from '../../src/shared/style-data.ts';
import {closeTime} from '../../server/close-store.ts';

const date='2026-12-29', previous='2026-12-28';
const auction=Date.parse(date+'T09:25:00+08:00'), morning=Date.parse(date+'T10:00:00+08:00');
const first='600001.SH',second='600002.SH',third='600003.SH';
const rows=[{code:'ti880001',name:'测试行业',kind:'cn_concept',up:[first,second],broken:[third]}];
function fixture() {
  const values=new Map([[first,0],[second,-2]]);
  const pool={kind:'up',date:previous,timestamp:closeTime(previous),total:3,items:[first,second,third].map(thscode=>({thscode}))};
  const prior={rows,date:previous,dailyDate:previous,ready:Array(3).fill(closeTime(previous))};
  const board={date,timestamp:morning,sealRate:0,sealed:0};
  const market={calendarVerified:true,date,timestamp:morning,earliestTimestamp:morning,total:20,up:0,median:0};
  const radar={rows,up:[first,second],date,dailyDate:previous,ready:[morning,morning,morning],warnings:[]};
  const style={timestamp:morning,gaps:[0,null,1]};
  const quotes={values,ready:[auction]};
  const data:Record<string,unknown>={'sentiment/pools':pool,'close/auction-now':quotes,'saved/radar':prior,
    sentiment:{board,market},radar,'close/style-now':style};
  const read=async<T>(source:string)=>{assert.ok(source in data);return data[source] as T;};
  return {pool,prior,read,radar,market,board,style,quotes};
}

test('盘中以当日交易日历为准，不能沿用昨日最后一根日线',async()=>{
  const session=await monitorSession('key',morning,async url=>{
    assert.equal(new URL(url).searchParams.get('end_date'),'20261229');
    return {code:0,data:{item:[{date:previous},{date},{date:'2026-12-30'}]}};
  });
  assert.equal(session.date,date);
  assert.equal(session.previous,previous);
  assert.equal(session.verified,true);
});

test('盘前只用昨日涨停池与竞价终态，保留零、缺样本及昨日主线，禁用盘中价格',async()=>{
  const {read,prior,pool}=fixture();
  const sample=await monitorSample(read,'auction',date,previous,()=>auction);
  assert.ok(sample.kind==='auction');
  assert.equal(sample.average,-1);
  assert.equal(sample.negative,1);
  assert.equal(sample.valid,2);
  assert.equal(sample.total,3);
  assert.equal(sample.themes[0].average,-1);
  assert.equal(sample.themes[0].valid,2);
  assert.equal(sample.notes.length,2);
  prior.ready[0]=auction;
  assert.deepEqual((await monitorSample(read,'auction',date,previous,()=>auction)).themes,[]);
  pool.date=date;
  await assert.rejects(monitorSample(read,'auction',date,previous,()=>auction));
});

test('竞价逐批校验终态、成交量和时间，缺失不能当作平开，不能到 09:30 后补采',async()=>{
  const item=[{thscode:first,auction_pct:0,auction_volume:8},{thscode:second,auction_pct:0,auction_volume:0}];
  const data={timestamp:auction,auction_phase:'closed',data_status:'final',item};
  const get=async()=>({code:0,data});
  const a=await auctions('key',[first,second],date,get);
  assert.deepEqual([...a.values],[[first,0]]);
  assert.deepEqual(a.ready,[auction]);
  data.data_status='pending';
  await assert.rejects(auctions('key',[first,second],date,get));
  const {read,quotes}=fixture();
  quotes.ready.push(auction+1);
  await assert.rejects(monitorSample(read,'auction',date,previous,()=>auction));
  quotes.ready.pop();
  await assert.rejects(monitorSample(read,'auction',date,previous,()=>auction+300000));
  quotes.values.clear();
  await assert.rejects(monitorSample(read,'auction',date,previous,()=>auction));
});

test('盘中指数按代码对齐，顺序、缺价、重复、错码和真实零',async()=>{
  const [a,b]=stylePairs;
  const row=(thscode:string,pct:number)=>({thscode,last_price:10,prev_price:10,price_change_ratio_pct:pct});
  const item=[row(b.b,1),row(a.a,0),row(a.b,0),row(b.a,3)];
  const get=async()=>({code:0,data:{timestamp:morning,item}});
  assert.deepEqual((await liveStyles('key',get)).gaps,[0,2,null]);
  item.push(row(a.a,2));
  await assert.rejects(liveStyles('key',get));
  item.pop();
  item.push(row(first,3));
  await assert.rejects(liveStyles('key',get));
});

test('盘中温度可以为零。错日统计、未来风格和早于窗口的雷达不能混入',async()=>{
  const {read,board,style,radar}=fixture();
  const sample=await monitorSample(read,'morning',date,previous,()=>morning);
  assert.ok(sample.kind==='intraday');
  assert.equal(sample.temperature,0);
  assert.equal(sample.sealed,0);
  assert.equal(sample.poolSealed,2);
  assert.ok(sample.notes.some(n=>n.includes('家数不同')));
  assert.equal(sample.themes?.[0].sealed,2);
  assert.equal(sample.styles[0],0);
  board.date=previous;
  style.timestamp++;
  radar.ready[1]--;
  const partial=await monitorSample(read,'morning',date,previous,()=>morning);
  assert.ok(partial.kind==='intraday');
  assert.equal(partial.temperature,null);
  assert.equal(partial.sealed,null);
  assert.equal(partial.themes,null);
  assert.deepEqual(partial.styles,[null,null,null]);
  assert.equal(partial.notes.length,3);
});

test('个股池最新一页有效，早一页越界时舍弃主线或拒绝竞价',async()=>{
  const {read,radar,pool}=fixture();
  Object.assign(radar,{earliestPool:morning-1});
  const sample=await monitorSample(read,'morning',date,previous,()=>morning);
  assert.equal(sample.themes,null);
  Object.assign(pool,{earliestTimestamp:closeTime(previous)-1});
  await assert.rejects(monitorSample(read,'auction',date,previous,()=>auction));
});

test('跨窗口、回拨、盘中混页、未核实日历均不保存',async()=>{
  const {read,market}=fixture();
  market.earliestTimestamp--;
  await assert.rejects(monitorSample(read,'morning',date,previous,()=>morning));
  market.earliestTimestamp=morning;
  market.timestamp++;
  await assert.rejects(monitorSample(read,'morning',date,previous,()=>morning));
  market.timestamp=morning;
  let n=0;
  await assert.rejects(monitorSample(read,'morning',date,previous,()=>++n===1 ? morning+5 : morning));
  await assert.rejects(monitorSample(read,'morning',date,previous,()=>morning+600000));
  market.calendarVerified=false;
  await assert.rejects(monitorSample(read,'morning',date,previous,()=>morning));
});
