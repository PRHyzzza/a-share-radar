import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {mkdtemp, readdir, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer, type Loaders} from '../../server/index.ts';
import {readCliModel, readConfig, readModelKey} from '../../server/config.ts';
import {localFiles} from '../../server/close-store.ts';
import {deepseekBase, openaiBase} from '../../src/shared/access.ts';
import {stylePairs} from '../../src/shared/style-data.ts';
import {baseCode, sectors} from '../../src/shared/rotation.ts';

const deploy = {bases:[deepseekBase,openaiBase]};
const id = 'a'.repeat(32);
const http = globalThis.fetch;
const ai = 'test-ai-only', market = 'test-market-only';
const archive = {id,date:'2026-01-05',captured:123,privateNote:'owner-only',warnings:[],watches:[],
  evidence:[{id:'S1',area:'style',label:'风格',value:'样例',detail:'测试',source:'示例'}]};

test('ETF 统计限定个人存档，只读查看不触发行情，日历异常保留上次结果',async t=>{
  const dates=Array.from({length:45},(_,i)=>new Date(Date.UTC(2025,0,1+i)).toISOString().slice(0,10));
  const code=Object.keys(sectors)[0], prices=Array(45).fill(100);
  prices[15]=80; prices[20]=90;
  let calls=0;
  const {browser}=await setup(t,new Map([['fuyao',()=>({dates,expectedDate:dates.at(-1),
    calendarVerified:++calls===1, prices:{[baseCode]:Array(45).fill(100),[code]:prices}})]]));
  const a=browser(),b=browser();
  await a.save({marketKey:market});
  await b.save({marketKey:'other-market'});
  assert.equal((await a.post('brief/study?asOf=2030-01-01')).status,400);
  assert.equal(calls,0);
  const study=await (await a.post('brief/study')).json();
  assert.equal(study.events[0].code,code);
  assert.equal(study.stats[0].median,0);
  assert.deepEqual(await (await b.post('brief/history')).json(),{samples:[],study:null});
  await a.save({marketKey:'rotated'});
  assert.equal((await a.post('brief/study')).status,502);
  await a.save({marketKey:null});
  assert.deepEqual((await (await a.post('brief/history')).json()).study,study);
  assert.equal(calls,2);
});
async function setup(t:TestContext, loaders?:Loaders, origin?:string) {
  const dir = await mkdtemp(join(tmpdir(),'byok-'));
  await localFiles(dir).save('snap-'+id,archive);
  const app = createServer(loaders,{storeDir:dir,deployment:{...deploy,origin},autoClose:true,
    model:{models:['server-personal'],run:async()=>{throw Error('unexpected private model');}}});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(async()=>{
    await new Promise<void>(resolve=>app.close(()=>resolve()));
    await rm(dir,{recursive:true,force:true});
  });
  const address = app.address();
  assert.ok(address && typeof address==='object');
  const url='http://127.0.0.1:'+address.port;
  const browser = () => {
    let cookie='',scope='';
    async function post(path:string,body?:unknown,extra:Record<string,string>={}) {
      return http(url+'/api/'+path,{method:'POST',headers:{origin:url,cookie,
        'X-Market-Action':'sync','Content-Type':'application/json','X-Jianwei-Scope':scope,...extra},
        body:body===undefined ? undefined : JSON.stringify(body)});
    }
    async function save(patch:unknown) {
      const response=await post('access/save',patch);
      const data=await response.json();
      assert.equal(response.status,200,JSON.stringify(data));
      const cookies=response.headers.getSetCookie();
      assert.equal(cookies.length,2);
      for (const c of cookies) assert.match(c,/HttpOnly; SameSite=Strict; Path=\//);
      cookie=cookies.map(c=>c.split(';')[0]).join('; ');
      scope=data.scope;
      assert.ok(!JSON.stringify(data).includes(ai) && !JSON.stringify(data).includes(market));
      return data;
    }
    return {post,save,headers:()=>({cookie,'X-Jianwei-Scope':scope})};
  };
  return {browser,dir,url};
}

test('deployment fails closed and cannot inherit local keys, CLI or arbitrary provider destinations',()=>{
  const env={DEPLOY_MODE:'public',PUBLIC_ORIGIN:'https://radar.example',AI_API_BASES:'https://gateway.example/v1/',
    FUYAO_API_KEY:'operator-market',DEEPSEEK_API_KEY:'operator-ai',JIANWEI_CLI_MODEL:'operator/tool'};
  const config=readConfig(tmpdir(),env);
  assert.equal(config.fuyaoKey,'');
  assert.equal(readModelKey(tmpdir(),env),'');
  assert.equal(readCliModel(tmpdir(),env),'');
  assert.equal(readCliModel(tmpdir(),{JIANWEI_CLI_MODEL:'trae-cn/deepseek-v4.1-flash[1m]'}),'trae-cn/deepseek-v4.1-flash[1m]');
  assert.deepEqual(config.deployment?.bases,[...deploy.bases,'https://gateway.example/v1']);
  for(const value of ['http://untrusted.example','https://u:p@a.example','https://a.example/?key=x','https://a.example#bad'])
    assert.throws(()=>readConfig(tmpdir(),{...env,AI_API_BASES:value}));
  for (const DEPLOY_MODE of ['local','pbulic']) assert.throws(()=>readConfig(tmpdir(),{...env,DEPLOY_MODE}));
});

test('public requests without credentials never reach paid routes, the local archive or a configured local model',async t=>{
  const {browser}=await setup(t);
  const a=browser();
  const remote=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected external call');});
  assert.equal((await (await a.post('access')).json()).mode,'public');
  assert.deepEqual(await (await a.post('brief/index')).json(),{models:[],history:[]});
  for (const path of ['radar','radar/metrics','radar/concepts','radar/rotation','styles','industry',
    'industry/detail','industry/archive','sentiment','sentiment/feedback','sentiment/ladder','sentiment/pools',
    'sentiment/history','fuyao','brief/snapshot','brief/check?id='+id,'brief/view?id='+id,'brief/generate',
    'brief/events?id='+id+'&code=600001.SH','brief/history','brief/verify','brief/study'])
    assert.equal((await a.post(path)).status,403,path);
  assert.equal((await a.post('close/board')).status,404);
  assert.equal((await a.post('access/save',{marketKey:market},{origin:'https://other.example'})).status,403);
  assert.equal((await a.post('access/save',{marketKey:market},{'X-Market-Action':'other'})).status,403);
  assert.equal((await a.post('access/save?marketKey=bad',{})).status,400);
  assert.equal((await a.post('access/save',{marketKey:'a'.repeat(9000)})).status,413);
  for (const patch of [{},{aiKey:[]},{marketKey:'bad\nvalue'},{marketKey:market,scope:'fake'},{aiKey:ai,base:'https://other.example'}])
    assert.equal((await a.post('access/save',patch)).status,400);
  assert.equal(remote.mock.callCount(),0);
});

test('independent caches, credential rotation and revocation also apply to direct calls',async t=>{
  let calls=0;
  const {browser}=await setup(t,new Map([['styles',()=>++calls]]));
  const a=browser(), b=browser();
  const first=await a.save({marketKey:market});
  const second=await b.save({marketKey:'second-market'});
  assert.notEqual(first.scope,second.scope);
  assert.equal(first.ai,false);
  assert.equal((await a.post('brief/generate')).status,403);
  assert.equal((await a.post('brief/auto?enabled=1')).status,404);
  assert.equal((await a.post('brief/monitor?mode=intraday&enabled=1')).status,404);
  assert.equal((await a.post('brief/monitor')).status,404);
  assert.equal((await a.post('close/style-now')).status,404);
  assert.equal((await (await a.post('brief/index')).json()).monitor,undefined);
  assert.equal((await a.post('brief/scheduledSnapshot')).status,404);
  assert.equal((await a.post('close/calendar')).status,404);
  assert.equal((await (await a.post('brief/index')).json()).autoClose,undefined);
  assert.equal(await (await a.post('styles')).json(),1);
  assert.equal(await (await a.post('styles')).json(),1);
  assert.equal(await (await b.post('styles')).json(),2);
  assert.equal((await a.post('styles',undefined,{'X-Jianwei-Scope':second.scope})).status,409);
  const old=a.headers();
  await a.save({marketKey:'rotated'});
  assert.equal((await a.post('styles',undefined,old)).status,403);
  assert.equal(await (await a.post('styles')).json(),3);
  const status=await a.save({marketKey:null,aiKey:ai});
  assert.equal(status.market,false);
  assert.equal((await a.post('brief/events?id='+id+'&code=600001.SH')).status,403);
  assert.equal(status.ai,true);
  assert.equal((await a.post('styles')).status,403);
  assert.equal((await a.post('access/save',{base:openaiBase,model:'sample'})).status,400);
  assert.equal((await a.post('access/exit')).status,200);
  assert.equal((await (await a.post('access')).json()).scope,'');
  assert.equal((await a.post('brief/index')).status,409);
  assert.equal(await (await b.post('styles')).json(),2);
});

test('public reverse proxy requires the configured host and HTTPS origin, sets secure host cookies',async t=>{
  const origin='https://radar.example';
  const {url}=await setup(t,undefined,origin);
  async function post(extra:Record<string,string>={}) {
    const req=request(url+'/api/access/save',{method:'POST',headers:{
      host:'radar.example',origin,'X-Market-Action':'sync','Content-Type':'application/json',
      'X-Forwarded-Proto':'https',...extra}});
    const response=once(req,'response');
    req.end(JSON.stringify({marketKey:market}));
    const [res]=await response;
    res.resume();
    await once(res,'end');
    return res;
  }
  const rejected:Record<string,string>[]=[{host:'other.example'},{origin:'http://radar.example'},{'X-Forwarded-Proto':'http'}];
  for (const extra of rejected) assert.equal((await post(extra)).statusCode,403);
  const res=await post();
  assert.equal(res.statusCode,200);
  const cookies=res.headers['set-cookie'];
  assert.equal(cookies.length,2);
  assert.match(cookies[0],/^__Host-jw-space=[a-f0-9]{64}; Max-Age=15552000;/);
  assert.match(cookies[1],/^__Host-jw-session=[a-f0-9]{64}; HttpOnly/);
  for(const cookie of cookies) assert.match(cookie,/; HttpOnly; SameSite=Strict; Path=\/; Secure$/);
});

test('missing session cookie or 8-hour expiry disables both keys while retaining the archive',async t=>{
  let now=Date.now();
  t.mock.method(Date,'now',()=>now);
  const {browser}=await setup(t,new Map([['styles',()=>1]]));
  const a=browser();
  const initial=await a.save({marketKey:market,aiKey:ai});
  assert.equal(initial.expires,now+8*3600000);
  now+=3600000;
  assert.equal((await a.save({model:'another'})).expires,initial.expires);
  const archiveOnly={cookie:a.headers().cookie.split(';')[0]};
  for (const extra of [archiveOnly,{}]) {
    if (!('cookie' in extra)) now=initial.expires;
    const status=await (await a.post('access',undefined,extra)).json();
    assert.equal(status.scope,initial.scope);
    assert.equal(status.expires,null);
    assert.equal(status.market,false);
    assert.equal(status.ai,false);
    assert.equal((await a.post('styles',undefined,extra)).status,403);
    assert.equal((await a.post('brief/generate',undefined,extra)).status,403);
    assert.deepEqual(await (await a.post('brief/index',undefined,extra)).json(),{history:[],models:[]});
  }
  assert.equal((await a.save({marketKey:market})).scope,initial.scope);
  assert.equal((await a.post('styles')).status,200);
});

test('real transport dispatches each visitor’s Fuyao key and never uses a server credential',async t=>{
  const {browser}=await setup(t);
  const seen:string[]=[];
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.ok(url.startsWith('https://fuyao.aicubes.cn/'));
    seen.push(new Headers(init.headers).get('X-api-key')!);
    return Response.json({code:2001});
  });
  for (const key of [market,'other-market']) {
    const a=browser();
    await a.save({marketKey:key});
    const r=await a.post('styles');
    assert.equal(r.status,502);
    assert.ok(!(await r.text()).includes(key));
  }
  assert.deepEqual(seen,[market,'other-market']);
});

test('public snapshot, report and history are private, compatible model receives only visitor credentials',async t=>{
  const dates=['2026-01-05','2026-01-06','2026-01-07','2026-01-08','2026-01-09','2026-01-12'];
  const prices=Object.fromEntries(stylePairs.flatMap(({a,b})=>[[a,[1,1,1,1,1,2]],[b,[1,1,1,1,1,1]]]));
  const {browser,dir}=await setup(t,new Map<string,()=>unknown>([
    ['styles',()=>({dates,prices})],
    ['close/events',()=>({captured:Date.now(),cutoff:Date.now(),coverage:['新闻 · 1 条'],
      rows:[{kind:'news',title:'事件测试',source:'示例',detail:'',published:Date.parse(dates.at(-1)!+'T10:00:00+08:00')} ]})]
  ]));
  const a=browser(), b=browser();
  await a.save({marketKey:market,aiKey:ai,model:'demo-model',base:openaiBase});
  await b.save({marketKey:'other-market',aiKey:'other-ai'});
  const remote=t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(url,openaiBase+'/chat/completions');
    assert.equal(new Headers(init.headers).get('Authorization'),'Bearer '+ai);
    assert.equal(init.redirect,'error');
    const body=JSON.parse(String(init.body));
    assert.equal(body.model,'demo-model');
    assert.ok(!body.thinking && !String(init.body).includes(market));
    const content=JSON.stringify({findings:[{area:'style',text:'对照样本',refs:['S1'],calls:{S1:'continue',S2:'break',S3:'skip'}},
      {area:'risk',text:'存在缺失项',refs:['R3']}]});
    return Response.json({choices:[{message:{content}}]});
  });
  const index=await (await a.post('brief/index')).json();
  assert.deepEqual(index.history,[]);
  assert.deepEqual(index.models,[openaiBase+' · demo-model']);
  const snap=await (await a.post('brief/snapshot')).json();
  assert.ok(snap.snapshot?.id,JSON.stringify(snap));
  const sid=snap.snapshot.id;
  const generate=(model:string)=>'brief/generate?'+new URLSearchParams({id:sid,again:'0',model});
  for (const name of ['server-personal','workbuddy/deepseek-v4.1-flash[1m]','trae-cn/deepseek-v4.1-flash[1m]'])
    assert.equal((await a.post(generate(name))).status,403);
  assert.equal(remote.mock.callCount(),0);
  const response=await a.post(generate(index.models[0]));
  const result=await response.json();
  assert.equal(response.status,200,JSON.stringify(result));
  assert.equal(result.reports[0].findings[0].text,'对照样本');
  assert.equal(remote.mock.callCount(),1);
  const events='brief/events?id='+sid+'&code=600001.SH';
  assert.notEqual((await b.post(events)).status,200);
  const eventResult=await (await a.post(events)).json();
  assert.equal(eventResult.snapshot?.events?.originalId,sid);
  const eventView='brief/view?id='+eventResult.snapshot.id;
  assert.notEqual((await b.post(eventView)).status,200);
  assert.equal(remote.mock.callCount(),1);
  assert.deepEqual((await (await b.post('brief/index')).json()).history,[]);
  assert.notEqual((await b.post('brief/view?id='+sid)).status,200);
  assert.deepEqual(await (await b.post('brief/history')).json(),{samples:[],study:null});
  assert.equal((await a.post('brief/history?date=2026-01-05')).status,400);
  const cleared=await a.save({marketKey:null,aiKey:null});
  assert.equal(cleared.expires,null);
  assert.equal((await a.post(eventView)).status,200);
  assert.equal((await a.post(events)).status,403);
  assert.equal((await a.post('brief/verify')).status,403);
  assert.equal((await a.post('brief/study')).status,403);
  const history=await (await a.post('brief/history')).json();
  assert.equal(history.samples.length,3);
  assert.equal(history.samples[0].id,sid);
  assert.equal(history.samples[0].calls[0].model,index.models[0]);
  assert.ok(!JSON.stringify(history).includes('事件测试'));
  assert.equal((await a.post('brief/view?id='+sid)).status,200);
  assert.equal((await a.post(generate(index.models[0]))).status,403);
  for(const file of await readdir(dir,{recursive:true})) if(file.endsWith('.json')){
    const data=await readFile(join(dir,file),'utf8');
    assert.ok(!data.includes(ai) && !data.includes(market));
  }
});
