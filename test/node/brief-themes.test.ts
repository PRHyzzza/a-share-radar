import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot, type ReadSource} from '../../server/brief-snapshot.ts';
import {reviewThemes} from '../../server/brief-themes.ts';
import {messagesFor} from '../../server/brief-model.ts';
import {closedMembers, closedRadar, closeTime} from '../../server/close-store.ts';
import {assessTheme, themeSample, usableBreadth, type ThemeSample} from '../../src/shared/theme-life.ts';
import {at, core, date, dates, detail, fixture, quotes, radarDay} from '../fixtures/theme-days.ts';

const previous = dates.at(-2)!;
const sample:ThemeSample = {date,up:4,broken:1,first:2,peak:3,sealRate:.8,excess:2,amount:3,breadth:null};
const prev = {...sample,date:previous,up:3};
const assess = (s:Partial<ThemeSample>, before=prev) => assessTheme({...sample,...s},before);

test('four stages require observed adjacent samples and use the core concept, ladder, volume and breadth',()=>{
  assert.equal(assess({}, {...prev,up:1}).stage,'启动');
  assert.equal(assess({}).stage,'扩散');
  assert.equal(assess({first:4}).stage,null);
  assert.equal(assess({first:0}).stage,null);
  assert.equal(assess({up:3,broken:2,sealRate:.6}).stage,null);
  assert.equal(assess({up:3,broken:3,sealRate:.5}).stage,'分歧');
  assert.equal(assess({up:3,broken:2,sealRate:.6},{...prev,up:2}).stage,'扩散');
  assert.equal(assess({excess:null,amount:null}).stage,null);
  assert.equal(assess({excess:null,amount:null,breadth:{up:3,valid:6,total:9}}).stage,'扩散');
  assert.equal(assess({excess:null,amount:null,breadth:{up:3,valid:6,total:10}}).stage,null);
  const conflict = assess({breadth:{up:0,valid:6,total:9}});
  assert.equal(conflict.stage,'分歧');
  assert.match(conflict.counter.join(''),/不足一半/);
  assert.equal(assess({up:1,first:1,peak:1,sealRate:.5,excess:-1,amount:-10}).stage,'衰退');
  assert.equal(assess({up:0,first:0,peak:null,sealRate:0,amount:null,excess:null}).stage,'衰退');
  assert.equal(assessTheme(sample,null).stage,null);
  assert.equal(assessTheme(sample,{...prev,date}).stage,null);
  assert.equal(usableBreadth({up:0,valid:5,total:5}),0);
  assert.equal(usableBreadth({up:4,valid:4,total:4}),null);
});

test('snapshot freezes groups, daily points, related rotation and evidence but keeps the raw lists out of model input',async()=>{
  const snap = await buildSnapshot(fixture,()=>at);
  const review = snap.themes!, first = review.tracks[0];
  assert.equal(first.group.anchor.code,core);
  assert.deepEqual(first.group.concepts.map(c=>c.name),['示例算力','示例算力租赁']);
  assert.equal(first.group.up.length,4);
  assert.equal(first.group.broken.length,2);
  assert.equal(review.broad[0].name,'融资融券');
  assert.deepEqual(review.dates,dates.slice(-5));
  assert.deepEqual(first.days.map(d=>d?.up),[2,3,3,1,4]);
  assert.deepEqual(first.days.map(d=>d?.stage),['启动','扩散',null,'分歧','启动']);
  assert.equal(first.industries[0].code,'ti991001');
  assert.equal(first.industries[0].rotation?.to,'领先');
  const evidence = snap.evidence.find(e=>e.id==='T1')!;
  assert.match(evidence.detail,/组内去重涨停 4 家/);
  assert.match(evidence.detail,/成分上涨 7\/10/);
  const model = messagesFor(snap).user;
  assert.ok(model.includes('T1') && !model.includes('600001.SH') && !model.includes('ti992001'));
  assert.deepEqual(Object.keys(JSON.parse(model)),['date','evidence','warnings']);
});

test('a missing day or missing sector never becomes zero, current mapping delta cannot replace the archive',async()=>{
  const read:ReadSource = async <T>(name:string,p?:Record<string,string>) => {
    if (p?.date===previous && name==='saved/radar') return null as T;
    return fixture<T>(name,p);
  };
  const s=await buildSnapshot(read,()=>at);
  const days=s.themes!.tracks[0].days;
  assert.equal(days.at(-2),null);
  assert.equal(days.at(-1)?.stage,null);
  assert.match(s.warnings.join(''),/前一交易日收盘雷达/);
  const radar=radarDay(date);
  assert.equal(themeSample(radar,'ti000000',null,null),null);
  assert.equal(themeSample({...radar,up:[]},core,null,null),null);
  const partial=themeSample({...radar,unmatched:{industry:0,cn_concept:1}},core,null,null)!;
  assert.equal(assessTheme({...sample,incomplete:partial.incomplete},prev).stage,null);
  assert.equal(assessTheme(sample,{...prev,incomplete:partial.incomplete}).stage,null);
  assert.equal(themeSample(radar,core,null,detail(date,'ti000000'))?.breadth,null);
});

test('reject cross-day, future and mixed close inputs, keep history free of future prices',async()=>{
  const r=radarDay(date), m=detail(date,core);
  assert.equal(closedRadar({...r,ready:[at,at,at+1]},date,at),false);
  assert.equal(closedRadar({...r,ready:[at,at,at+86400000]},date,at+86400000),false);
  assert.equal(closedMembers({...m,earliestTimestamp:closeTime(date)-1},date,core,at),false);
  assert.equal(closedMembers({...m,verified:false},date,core,at),false);
  assert.equal(closedMembers(m,date,'ti000001',at),false);
  const prices=quotes('cn_concept');
  const before=themeSample(radarDay(previous),core,prices,null);
  prices.prices[core][dates.length-1]=999;
  prices.turnovers![core][dates.length-1]=null;
  assert.deepEqual(themeSample(radarDay(previous),core,prices,null),before);
  const wrong:ReadSource = async <T>(name:string,p?:Record<string,string>)=>{
    if (name==='close/themes') return {...prices,expectedDate:previous} as T;
    if (name==='saved/members'||name==='industry/detail') return {...m,timestamp:at+1} as T;
    return fixture<T>(name,p);
  };
  const day=(await reviewThemes(r,dates,undefined,wrong,()=>at,[])).tracks[0].days.at(-1)!;
  assert.equal(day.excess,null);
  assert.equal(day.amount,null);
  assert.equal(day.breadth,null);
  assert.equal(day.stage,null);
});

test('cross-day review never calls current membership and missing historical radar never triggers a price request',async()=>{
  const calls:string[]=[];
  const read:ReadSource=async <T>(name:string,p?:Record<string,string>)=>{
    calls.push(name);
    if(name==='saved/members')return null as T;
    return fixture<T>(name,p);
  };
  const snap=await buildSnapshot(read,()=>at+86400000);
  assert.ok(snap.themes!.tracks.every(t=>t.days.every(d=>d?.breadth==null)));
  assert.ok(!calls.includes('industry/detail') && !calls.includes('radar'));
  assert.equal(calls.filter(c=>c==='close/themes').length,1);
  calls.length=0;
  const empty=await buildSnapshot(async <T>(name:string,p?:Record<string,string>)=>
    name==='saved/radar' ? null as T : read<T>(name,p),()=>at+86400000);
  assert.equal(empty.themes,undefined);
  assert.ok(!calls.includes('close/themes'));
});

test('an extended calendar never reads an archive newer than the radar or changes the last session',async()=>{
  const read:ReadSource=async <T>(name:string,p?:Record<string,string>)=>{
    if (p?.date) assert.ok(p.date<=date);
    return fixture<T>(name,p);
  };
  const r=radarDay(date);
  const result=await reviewThemes(r,[...dates,'2026-12-28'],undefined,read,()=>at,[]);
  assert.deepEqual(result.dates,dates.slice(-5));
  assert.equal(result.tracks[0].days.at(-1)?.stage,'启动');
  await assert.rejects(reviewThemes(r,dates.slice(0,-1),undefined,read,()=>at,[]),/交易日历/);
});

test('a cooling group with confirmed broken boards survives the top-four cutoff, a missing one does not',async()=>{
  const radar = radarDay(date), before = radarDay(previous);
  const row = {...radar.rows[6], code:'ti992080', name:'降温组', up:[], broken:[radar.broken[0].thscode]};
  radar.rows.push(row);
  before.rows.push({...row,up:before.up.slice(0,3).map(s=>s.thscode)}, {...row,code:'ti992081',up:before.up.map(s=>s.thscode)});
  const read:ReadSource=async <T>(name:string,p?:Record<string,string>)=>
    name==='saved/radar' && p?.date===previous ? before as T : fixture<T>(name,p);
  const review=await reviewThemes(radar,dates,undefined,read,()=>at,[]);
  assert.equal(review.tracks.length,5);
  assert.equal(review.tracks.at(-1)?.group.anchor.code,row.code);
  assert.equal(review.tracks.at(-1)?.days.at(-1)?.stage,'衰退');
  assert.equal(review.tracks.at(-1)?.days.at(-1)?.up,0);
});

test('one batch and at most six member reads, authentication or rate errors stop further network reads',async()=>{
  const calls:string[]=[];
  const read:ReadSource=async <T>(name:string,p?:Record<string,string>)=>{
    if (name.startsWith('saved/')) return name==='saved/radar' ? radarDay(p!.date) as T : null as T;
    calls.push(name);
    if (name==='radar') {
      const r=radarDay(date);
      for (let i=0;i<8;i++)r.rows.push({...r.rows[6],code:'ti99700'+i,up:[r.up[0].thscode]});
      return r as T;
    }
    if (name==='industry/detail') throw Object.assign(Error('limit'),{fuyaoCode:4001});
    return fixture<T>(name,p);
  };
  const s=await buildSnapshot(read,()=>at);
  assert.ok(s.themes!.tracks.length<=6);
  assert.equal(calls.filter(c=>c==='close/themes').length,1);
  assert.equal(calls.filter(c=>c==='industry/detail').length,1);
  assert.equal(calls.at(-1),'industry/detail');
  assert.ok(s.warnings.some(w=>w.includes('额度受限')));
});
