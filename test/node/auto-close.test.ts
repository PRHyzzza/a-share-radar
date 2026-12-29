import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {autoClose} from '../../server/auto-close.ts';
import {briefService} from '../../server/brief-service.ts';
import {localFiles,closeTime} from '../../server/close-store.ts';
import {createServer, type Loaders} from '../../server/index.ts';
import {fuyaoData} from '../../server/providers.ts';
import {stylePairs} from '../../src/shared/style-data.ts';
import type {BriefView} from '../../src/shared/brief.ts';

const date='2026-12-28', at=closeTime(date)+300000, ten=600000;
const dates=['2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-25',date];
const prices=Object.fromEntries(stylePairs.flatMap(({a,b})=>[[a,[1,1,1,1,1,2]],[b,[1,1,1,1,1,1]]]));
const sample:BriefView={snapshot:{date,captured:at,id:'a'.repeat(32),rules:'test',evidence:[],warnings:[],watches:[]},reports:[]};
const deps = {available:true, index:async()=>({models:[],history:[]}), calendar:async()=>dates, capture:async()=>sample};

async function folder(t:TestContext) {
  const dir=await mkdtemp(join(tmpdir(),'jw-auto-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('默认关闭、无密钥和非交易日无付费快照，禁用后次日不再运行',async t=>{
  const files=localFiles(await folder(t));
  let now=at,calendars=0;
  const make=(available:boolean)=>autoClose(files,{...deps,available,calendar:async()=>{
    calendars++; return dates.slice(0,-1);
  },capture:async()=>assert.fail('unexpected collection')},()=>now);
  await assert.rejects(make(false).change(true),/密钥/);
  const a=make(true);
  await a.tick();
  assert.deepEqual(await files.keys(),[]);
  await a.change(true);
  now=at-1;
  await a.tick();
  assert.equal(calendars,0);
  now++;
  await Promise.all([a.tick(),a.tick()]);
  assert.equal((await a.status()).last?.phase,'skipped');
  await make(true).tick();
  await a.change(false);
  now+=86400000;
  await make(true).tick();
  assert.equal(calendars,1);
});

test('按原快照去重，事件副本和未来快照不阻断，手动同步与任务复用同一个进行中的请求',async t=>{
  const files=localFiles(await folder(t));
  let reads=0, calendar=0;
  let release!:()=>void, begin!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const started=new Promise<void>(resolve=>{begin=resolve;});
  const service=briefService(files,async <T>(name:string)=>{
    if (name==='styles') {reads++; begin(); await gate; return {dates,prices} as T;}
    return null as T;
  },{models:[],run:async()=>assert.fail('no model')},()=>at);
  const create=()=>autoClose(files,{available:true,calendar:async()=>{calendar++;return dates;},
    capture:service.scheduledSnapshot,index:service.index},()=>at);
  await files.save('snap-event',{...sample.snapshot,events:{code:'600001.SH'}});
  await files.save('snap-future',{...sample.snapshot,captured:at+1});
  const a=create();
  await a.change(true);
  const job=a.tick();
  await started;
  const manual=service.snapshot();
  release();
  await job;
  const snap=(await manual).snapshot;
  assert.equal((await a.status()).last?.snapshotId,snap.id);
  assert.equal((await a.status()).last?.phase,'saved');
  assert.equal(reads,1);
  await create().tick();
  assert.equal(calendar,1);
  assert.equal((await service.index()).history.length,3);
  await files.save('auto-close-last',null);
  await create().tick();
  assert.equal((await a.status()).last?.phase,'manual');
  assert.equal(calendar,1);
  assert.deepEqual(await files.read('snap-'+snap.id),snap);
});

test('服务启动后无需浏览器，定时器跨过 15:05 自动触发，重启不再采集',async t=>{
  const files=localFiles(await folder(t));
  let now=at-60000, calls=0;
  const create=()=>autoClose(files,{...deps,capture:async()=>{calls++;return sample;}},()=>now);
  const a=create();
  await a.change(true);
  t.mock.timers.enable({apis:['setInterval']});
  a.start();
  await a.tick();
  assert.equal(calls,0);
  now=at;
  t.mock.timers.tick(60000);
  for(let i=0;i<60 && (await a.status()).last?.phase!=='saved';i++) await delay(10);
  assert.equal(calls,1);
  assert.equal((await a.status()).last?.phase,'saved');
  a.stop();
  const restart=create();
  restart.start();
  await restart.tick();
  restart.stop();
  assert.equal(calls,1);
});

test('错误交易日、缺价、跨日均不能生成旧日或未来快照',async t=>{
  const files=localFiles(await folder(t));
  let now=at, reads=0;
  const service=briefService(files,async <T>(name:string)=>{
    if(name==='styles') {
      reads++;
      if(reads===1) return {dates:dates.slice(0,-1),prices} as T;
      if(reads===2) return {dates,prices:{}} as T;
      return {dates,prices} as T;
    }
    now=at+86400000;
    return null as T;
  },undefined,()=>now);
  const make=()=>autoClose(files,{...deps,capture:service.scheduledSnapshot},()=>now);
  await make().change(true);
  await make().tick();
  assert.equal((await make().status()).last?.phase,'retry');
  now+=ten-1;
  await make().tick();
  assert.equal(reads,1);
  now++;
  await make().tick();
  assert.equal(reads,2);
  now+=ten;
  await make().tick();
  assert.equal((await make().status()).last?.phase,'failed');
  assert.deepEqual((await service.index()).history,[]);
});

test('中断重启等候冷却，限额、鉴权失败当天停机，不回传密钥',async t=>{
  for(const fuyaoCode of [2001,2003,4001]){
    const files=localFiles(await folder(t));
    let now=at, calls=0;
    const a=autoClose(files,{...deps,calendar:async()=>{
      calls++;throw Object.assign(Error('secret-key'),{fuyaoCode});
    }},()=>now);
    await a.change(true);
    await files.save('auto-close-last',{date,attempts:1,phase:'running',updated:at,used:10});
    await a.tick();
    assert.equal(calls,0);
    now+=ten;
    await a.tick();
    now+=ten;
    await a.tick();
    const status=await a.status();
    assert.equal(status.last?.phase,'failed');
    assert.equal(status.last?.attempts,2);
    assert.equal(status.last?.used,10);
    assert.equal(calls,1);
    assert.doesNotMatch(JSON.stringify(status),/secret-key/);
  }
});

test('分页与秒限重试计入每日上限，跨任务重启共享预算，手动请求不受影响',async t=>{
  const files=localFiles(await folder(t));
  let now=at, calls=0;
  const get=async()=> ++calls===1 ? {code:4001,message:'rate_limited'} : {code:0,data:{}};
  const req=()=>fuyaoData('key','sample',{},'测试',new AbortController().signal,get);
  const make=()=>autoClose(files,{...deps,calendar:async()=>{
    await req();
    if (now===at) throw Error('temporary');
    for(let i=0;i<125;i++) await req();
    return dates;
  }},()=>now);
  const a=make();
  await a.change(true);
  await a.tick();
  assert.equal((await a.status()).last?.used,2);
  now+=ten;
  await make().tick();
  const status=await a.status();
  assert.equal(status.last?.phase,'failed');
  assert.equal(calls,status.limit);
  assert.equal(status.last?.used,status.limit);
  await req();
  assert.equal(calls,status.limit+1);
});

test('本机 API 仅接受明确开关，启用即补采，用户不能指定任务日期',async t=>{
  t.mock.method(Date,'now',()=>at);
  const dir=await folder(t);
  let reads=0;
  const loaders:Loaders=new Map<string,()=>unknown>([['close/calendar',()=>dates],['styles',()=>{reads++;return {dates,prices};}]]);
  const server=createServer(loaders,{autoClose:true,storeDir:dir,model:{models:[],run:async()=>assert.fail('no model')}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert.ok(address && typeof address==='object');
  const origin='http://127.0.0.1:'+address.port;
  const post=(path:string,from=origin)=>fetch(origin+'/api/brief/'+path,{method:'POST',headers:{origin:from,'X-Market-Action':'sync'}});
  try {
    for (const path of ['auto','auto?enabled=true','auto?enabled=1&enabled=0','auto?enabled=1&date='+date])
      assert.equal((await post(path)).status,400);
    assert.equal((await post('auto?enabled=1','https://example.org')).status,403);
    assert.equal((await post('scheduledSnapshot')).status,404);
    assert.equal((await (await post('index')).json()).autoClose.enabled,false);
    assert.equal(reads,0);
    assert.equal((await (await post('auto?enabled=1')).json()).enabled,true);
    let index;
    for(let i=0;i<60;i++){
      index=await (await post('index')).json();
      if(index.autoClose.last?.phase==='saved') break;
      await delay(10);
    }
    assert.equal(index.autoClose.last?.phase,'saved');
    assert.equal(index.history.length,1);
    assert.equal(index.history[0].date,date);
    assert.equal(reads,1);
    assert.equal((await (await post('auto?enabled=0')).json()).enabled,false);
  } finally {await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
