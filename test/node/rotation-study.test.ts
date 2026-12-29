import test from 'node:test';
import assert from 'node:assert/strict';
import {baseCode, point} from '../../src/shared/rotation.ts';
import {rotationStudy, type RotationStudy} from '../../src/shared/rotation-study.ts';
import type {MarketData} from '../../src/shared/types.ts';

const pool = {A:'甲'};
function market(): MarketData {
  const dates: string[] = [];
  const cursor = new Date(Date.UTC(2025,0,2));
  while (dates.length < 55) {
    if (![0,6].includes(cursor.getUTCDay())) dates.push(cursor.toISOString().slice(0,10));
    cursor.setUTCDate(cursor.getUTCDate()+1);
  }
  // Three re-entries at offsets 22, 24 and 34, with overlapping outcome windows.
  const asset = Array(55).fill(116.6).fill(100,0,16).fill(80,16,21);
  asset.splice(21,14,90,105,95,106,106,106,115.5,85,95.4,85,85,94.5,95,116.6);
  asset[42]=126;
  asset[54]=93.28;
  return {dates,prices:{[baseCode]:Array(55).fill(100),A:asset}, calendarVerified:true,expectedDate:dates.at(-1)};
}

const rounded = (v:number|null) => v === null ? null : Number(v.toFixed(8));
const distribution = (s:RotationStudy['stats'][number]) =>
  [s.min,s.p25,s.median,s.p75,s.max].map(rounded);
const counts = (s:RotationStudy['stats'][number]) =>
  [s.valid,s.missing,s.pending,s.positive,s.flat,s.negative];
const returns = (study:RotationStudy) =>
  study.events.map(e=>study.stats.map(s=>rounded(e.returns[s.span])));

test('重复进入保留，持有期重叠不删样本，四分位线性插值',()=>{
  const data=market();
  const r=rotationStudy(data,pool,data.dates[54]);
  assert.deepEqual([r.start,r.end,r.skipped],[data.dates[0],data.dates[54],0]);
  assert.deepEqual(r.stats.map(s=>s.span),[5,10,20]);
  assert.deepEqual(r.events.map(e=>[e.date,e.code,e.name]),[22,24,34].map(i=>[data.dates[i],'A','甲']));
  assert.deepEqual(returns(r),[[10,-10,20],[-10,10,10],[0,0,-20]]);
  assert.deepEqual(r.stats.map(counts),[[3,0,0,1,1,1],[3,0,0,1,1,1],[3,0,0,2,0,1]]);
  assert.deepEqual(r.stats.map(distribution),[[-10,-5,0,5,10],[-10,-5,0,5,10],[-20,-5,10,15,20]]);
});

test('截止日之后不读行情，未到期与空分布不填零',()=>{
  const data=market();
  for(const prices of Object.values(data.prices)) {
    for(let i=28;i<prices.length;i++) Object.defineProperty(prices,i,{get(){throw Error('read future quote');}});
  }
  const r=rotationStudy(data,pool,data.dates[27]);
  assert.equal(r.end,data.dates[27]);
  assert.deepEqual(r.events.map(e=>e.date),[data.dates[22],data.dates[24]]);
  assert.deepEqual(returns(r),[[10,null,null],[null,null,null]]);
  assert.deepEqual(r.stats.map(counts),[[1,0,1,1,0,0],[0,0,2,0,0,0],[0,0,2,0,0,0]]);
  assert.deepEqual(r.stats.map(distribution),[Array(5).fill(10),Array(5).fill(null),Array(5).fill(null)]);
});

test('只使用两端正有限价格，区间内缺价不缩短交易日轴，各期独立计数',()=>{
  const data=market();
  data.prices.A[27]=null;
  data.prices.A[32]=0;
  data.prices.A[44]=null;
  const r=rotationStudy(data,pool,data.dates[54]);
  assert.deepEqual(returns(r),[[null,null,20],[-10,10,null],[0,null,-20]]);
  assert.deepEqual(r.stats.map(counts),[[2,1,0,0,1,1],[1,2,0,1,0,0],[2,1,0,1,0,1]]);
  assert.deepEqual(r.stats.map(distribution),[[-10,-7.5,-5,-2.5,0],Array(5).fill(10),[-20,-10,0,10,20]]);
  data.prices[baseCode][42]=Number.NaN;
  assert.equal(rotationStudy(data,pool,data.dates[54]).events[0].returns[20],null);
});

test('缺失象限不能跨日连成信号，基准有变化时按涨幅差计算',()=>{
  const data=market(), {A:asset,[baseCode]:bench}=data.prices;
  asset[15]=70;
  asset[21]=null;
  assert.equal(point(asset,bench,20)?.q,3);
  assert.equal(point(asset,bench,21),null);
  assert.equal(point(asset,bench,22)?.q,0);
  const r=rotationStudy(data,pool,data.dates[22]);
  assert.deepEqual(r.events,[]);
  assert.equal(r.skipped,2);
  bench[29]=105;
  assert.equal(rounded(rotationStudy(data,pool,data.dates[29]).events[0].returns[5]),-15);
});

test('未核验、错日、重复、倒序、空日历与无效截止日均被拒绝',()=>{
  const data=market(), asOf=data.dates[54];
  for(const patch of [{calendarVerified:false},{calendarVerified:undefined},{expectedDate:undefined},
    {expectedDate:'2000-01-01'},{dates:[]},{dates:[asOf,asOf]},{dates:['2025-13-01',asOf]},
    {dates:['2025-04-01',asOf]}])
    assert.throws(()=>rotationStudy({...data,...patch},pool,asOf));
  for(const end of ['2024-12-31','2025-02-30']) assert.throws(()=>rotationStudy(data,pool,end));
});
