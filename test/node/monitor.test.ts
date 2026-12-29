import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {monitor} from '../../server/monitor.ts';
import {monitorWindow} from '../../server/monitor-window.ts';
import {createServer,type Loaders} from '../../server/index.ts';
import {localFiles} from '../../server/close-store.ts';
import {fuyaoData} from '../../server/providers.ts';
import type {ReadSource} from '../../server/brief-snapshot.ts';

const date='2026-12-29', previous='2026-12-28', key='monitor-'+date;
const morning=Date.parse(date+'T10:00:00+08:00'), auction=Date.parse(date+'T09:25:00+08:00');
const pm=Date.parse(date+'T13:05:00+08:00');
const session={date,previous,verified:true};
const mood=(timestamp:number)=>({market:{timestamp,date,calendarVerified:true,total:100,up:10,median:0},board:null});
async function folder(t:TestContext) {
  const dir=await mkdtemp(join(tmpdir(),'jw-monitor-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}
function source(now:()=>number,calendar:()=>unknown):ReadSource {
  return async<T>(name:string)=>{
    if (name==='close/monitor-session') return await calendar() as T;
    if (name==='sentiment') return mood(now()) as T;
    throw Error('source unavailable');
  };
}

test('开关默认关闭，独立控制盘前与盘中，错过窗口不补，重启与并发不重复',async t=>{
  const files=localFiles(await folder(t));
  let now=auction,calls=0;
  const create=(available=true)=>monitor(files,source(()=>now,()=>{calls++;return session;}),available,()=>now);
  const a=create();
  await a.tick();
  assert.deepEqual(await files.keys(),[]);
  await assert.rejects(create(false).change('auction',true));
  const {enabled,next}=await a.change('intraday',true);
  assert.deepEqual(enabled,{auction:false,intraday:true});
  assert.equal(next,morning);
  await a.tick();
  assert.equal(calls,0);
  now=morning;
  await Promise.all([a.tick(),a.tick(),a.tick()]);
  await create().tick();
  assert.equal(calls,1);
  const saved=(await a.status()).day.attempts[0];
  assert.equal(saved.phase,'saved');
  assert.equal(saved.slot,'morning');
  assert.equal(saved.sample?.kind,'intraday');
  now=pm;
  await a.tick();
  assert.equal(calls,2);
  const day=(await a.status()).day;
  assert.equal(day.attempts.length,2);
  assert.deepEqual(day.attempts[0],saved);
  await a.change('intraday',false);
  now=Date.parse(date+'T14:30:00+08:00');
  await a.tick();
  assert.equal(calls,2);
  assert.deepEqual((await files.keys()).sort(),[key,'monitor-enabled-intraday']);
  now+=86400000;
  assert.deepEqual((await a.status(date)).day,day);
  assert.deepEqual((await a.status()).dates,[date]);
  assert.equal((await a.status()).day.attempts.length,0);
});

test('节假日、鉴权失败或日限后停止当日任务，不写入上游敏感报错',async t=>{
  for (const code of [0,2001,4001]) {
    const files=localFiles(await folder(t));
    let now=auction,calls=0;
    const a=monitor(files,source(()=>now,()=>{
      calls++;
      if (code) throw Object.assign(Error('secret'),{fuyaoCode:code});
      return {...session,date:previous};
    }),true,()=>now);
    await a.change('auction',true);
    await a.change('intraday',true);
    await a.tick();
    now=pm;
    await a.tick();
    const state=await a.status();
    assert.equal(calls,1);
    assert.equal(state.day.blocked,true);
    assert.equal(state.next,null);
    assert.doesNotMatch(JSON.stringify(state),/secret/);
  }
});

test('临时错误冷却后可重试，重启恢复中断，时钟回拨隐藏未来数据',async t=>{
  const files=localFiles(await folder(t));
  let now=morning,calendars=0;
  const make=()=>monitor(files,source(()=>now,()=>({...session,verified:++calendars>1})),true,()=>now);
  const a=make();
  await a.change('intraday',true);
  await a.tick();
  const state=await a.status();
  assert.equal(state.day.attempts[0].phase,'retry');
  assert.equal(state.next,morning+90000);
  state.day.attempts[0].phase='running';
  await files.save(key,state.day);
  now+=89999;
  await make().tick();
  assert.equal(calendars,1);
  now++;
  await make().tick();
  assert.equal(calendars,2);
  const saved=(await a.status()).day.attempts[0];
  assert.equal(saved.phase,'saved');
  assert.equal(saved.attempts,2);
  now=morning;
  assert.equal((await a.status()).day.attempts.length,0);
  assert.equal((await a.status()).next,null);
  now-=86400000;
  await make().tick();
  assert.equal(calendars,2);
  await assert.rejects(a.status(date));
});

test('计费以实际网络请求为准，分时段预算跨进程重启保留',async t=>{
  for(const [start,limit] of [[auction,12],[morning,30]]) {
    let now=start,used=0;
    const files=localFiles(await folder(t));
    const create=()=>monitor(files,source(()=>now,async()=>{
      for(let i=0;i<50;i++){
        await fuyaoData('test','sample',{},'test',new AbortController().signal,async()=>{
          used++;
          if(used===2) throw Error('temporary');
          return {code:0,data:{}};
        });
      }
      return session;
    }),true,()=>now);
    const a=create();
    await a.change(start===auction?'auction':'intraday',true);
    await a.tick();
    assert.equal((await a.status()).day.attempts[0].used,2);
    now+=90000;
    await create().tick();
    const entry=(await a.status()).day.attempts[0];
    assert.equal(entry.used,limit);
    assert.equal(used,limit);
    assert.equal(entry.phase,'failed');
    assert.equal(entry.sample,undefined);
  }
});

test('浏览器关闭时按时运行，禁用时段和到期重试不会干扰其他时段',async t=>{
  const files=localFiles(await folder(t));
  let now=morning-30000,calls=0;
  const a=monitor(files,source(()=>now,()=>{calls++;return session;}),true,()=>now);
  await a.change('intraday',true);
  t.mock.timers.enable({apis:['setInterval']});
  a.start();
  await a.tick();
  assert.equal(calls,0);
  now=morning;
  t.mock.timers.tick(30000);
  for(let i=0;i<60 && !(await a.status()).day.attempts[0]?.sample;i++) await delay(10);
  assert.equal(calls,1);
  assert.equal((await a.status()).next,pm);
  a.stop();
  assert.equal(monitorWindow(auction,null,{auction:false,intraday:true}).next,morning);
  assert.equal(monitorWindow(morning,null,{auction:true,intraday:false}).next,null);
});

test('本机 API 盘前按时采集，索引、历史和模型均不读取监控样本，拒绝日期指定、重复参数与跨域设置',async t=>{
  const storeDir=await folder(t);
  t.mock.method(Date,'now',()=>auction);
  let calls=0;
  const loaders:Loaders=new Map<string,()=>unknown>([
    ['close/monitor-session',()=>{calls++;return session;}],
    ['sentiment/pools',()=>({date:previous,kind:'up',items:[{thscode:'600123.SH'}],total:1,timestamp:auction-5000})],
    ['close/auction-now',()=>({values:new Map([['600123.SH',0]]),ready:[auction]})]
  ]);
  const server=createServer(loaders,{autoClose:true,storeDir,model:{models:[],run:async()=>assert.fail('unexpected model')}});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address();
  assert.ok(address && typeof address==='object');
  const origin='http://127.0.0.1:'+address.port;
  const post=(path:string,from=origin)=>fetch(origin+'/api/brief/'+path,{method:'POST',headers:{origin:from,'X-Market-Action':'sync'}});
  try {
    for(const args of ['mode=auction','enabled=1','mode=auction&enabled=true','mode=other&enabled=1',
      'mode=auction&enabled=1&date='+date,'date='+date+'&enabled=1','mode=auction&enabled=1&enabled=0'])
      assert.equal((await post('monitor?'+args)).status,400);
    assert.equal((await post('monitor?mode=auction&enabled=1','https://example.org')).status,403);
    assert.equal((await post('monitor?date='+previous)).status,200);
    assert.equal(calls,0);
    assert.equal((await post('monitor?mode=auction&enabled=1')).status,200);
    let index;
    for(let i=0;i<60;i++){
      index=await (await post('index')).json();
      if(index.monitor.day.attempts[0]?.phase==='saved') break;
      await delay(10);
    }
    assert.equal(index.monitor.day.attempts[0].sample.average,0);
    assert.equal(index.monitor.day.attempts[0].sample.kind,'auction');
    assert.deepEqual(index.history,[]);
    assert.deepEqual((await (await post('history')).json()).samples,[]);
    assert.equal((await post('monitor?mode=auction&enabled=0')).status,200);
    assert.equal(calls,1);
  } finally { await new Promise<void>(resolve=>server.close(()=>resolve())); }
});
