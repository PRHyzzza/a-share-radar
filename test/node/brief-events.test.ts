import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadEvents} from '../../server/brief-events.ts';
import {briefService} from '../../server/brief-service.ts';
import {messagesFor, parseFindings} from '../../server/brief-model.ts';
import {closeTime, localFiles} from '../../server/close-store.ts';
import type {CloseSnapshot} from '../../src/shared/brief.ts';
import type {GetJson} from '../../server/providers.ts';

const date = '2026-05-08', captured = closeTime(date)+1000, now = captured+60000;
const code = '600001.SH', id = 'a'.repeat(32);
const snapshot: CloseSnapshot = {date, captured, id, rules:'test', warnings:[], watches:[],
  evidence:[{id:'M1',area:'market',label:'测试',value:'样例',detail:'',source:'行情'}]};
const news = {items:[
  {title:'已公开',publish_time_ms:captured,jump_url:'https://news.example/original'},
  {title:'较晚',publish_time_ms:now},
  {title:'未来',publish_time_ms:now+1},
  {title:'错误日期',publish_time_ms:captured-86400000}
],has_more:true};
function fake(seen:string[]): GetJson {
  return async (url,headers) => {
    const u = new URL(url);
    seen.push(u.pathname);
    assert.equal(headers['X-api-key'],'visitor-only');
    if (u.pathname.endsWith('dragon-tiger-list')) {
      assert.equal(u.searchParams.get('date'),date);
      return {code:0,data:{trade_date:date,board_type:'all',stock_items:[
        {range_days:1,net_value:0,thscode:code},{range_days:3,net_value:50000,thscode:code}]}};
    }
    if (u.pathname.endsWith('abnormal-monitor-list')) return {code:2003};
    assert.equal(u.searchParams.get('thscode'),code);
    if (u.pathname.endsWith('notice/list')) return {code:0,data:{items:[{date,title:'公告标题',time:'1.9E9'}]}};
    if (u.pathname.endsWith('timeline-list')) return {code:0,data:news};
    assert.equal(u.searchParams.get('begin_date'),date);
    assert.equal(u.searchParams.get('end_date'),date);
    return {code:0,data:{items:[{analysis_content:'解读',tag_name:'大涨',first_publish_time:captured-30000}]}};
  };
}

test('五类按需查询，缺权限不冒充空结果，盘后事件及无时分来源保留原始口径',async () => {
  const seen:string[] = [];
  const batch = await loadEvents('visitor-only',code,date,captured,fake(seen),()=>now);
  assert.equal(seen.length,5);
  assert.equal(batch.rows.length,6);
  assert.ok(batch.coverage.some(s=>s.includes('无权限')));
  assert.ok(batch.coverage.some(s=>s.includes('新闻') && s.includes('部分')));
  assert.equal(batch.rows.filter(r=>r.published===null).length,3);
  assert.ok(batch.rows.some(r=>r.title==='较晚'));
  assert.ok(batch.rows.find(r=>r.kind==='anomaly')?.hypothesis);
  assert.doesNotMatch(JSON.stringify(batch),/未来|错误日期|visitor-only/);
});

test('跨日补查只用可回溯的新闻和异动，严格锁定原快照时点',async () => {
  const seen:string[] = [];
  const batch = await loadEvents('visitor-only',code,date,captured,fake(seen),()=>now+86400000);
  assert.equal(seen.length,2);
  assert.equal(batch.cutoff,captured);
  assert.equal(batch.rows.length,2);
  assert.doesNotMatch(JSON.stringify(batch.rows),/较晚|未来|错误日期/);
  assert.ok(batch.rows.some(r=>r.title==='已公开'));
});

test('日期切换、无效配置、密钥或额度错误不会留下伪造的空快照',async () => {
  let calls=0;
  const limited = async () => {calls++;return {code:4001,message:'daily_limited'};};
  await assert.rejects(loadEvents('',code,date,captured,limited,()=>now),/密钥/);
  await assert.rejects(loadEvents('key',code,date,now+1,limited,()=>now),/无效/);
  await assert.rejects(loadEvents('key',code,date,captured,limited,()=>now),/受限/);
  assert.equal(calls,1);
  let first=true;
  await assert.rejects(loadEvents('visitor-only',code,date,captured,fake([]),()=>{
    if (first) {first=false;return now;}
    return now+86400000;
  }),/日期/);
});

test('事件单独存档，合并并发，同一版本手动生成，原记录不变，链接不传模型且不能跨组归因',async t => {
  const dir = await mkdtemp(join(tmpdir(),'event-review-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const files = localFiles(dir);
  await files.save('snap-'+id,snapshot);
  let loads=0, models=0;
  const service = briefService(files,async <T>(name:string,p?:Record<string,string>)=>{
    assert.equal(name,'close/events');
    assert.equal(p?.date,date);
    assert.equal(p?.captured,String(captured));
    loads++;
    return await loadEvents('visitor-only',code,date,captured,fake([]),()=>now) as T;
  },{models:['mock'],run:async (_,snap)=>{
    models++;
    const findings = [{area:'market',text:'样本内数据',refs:['M1']},{area:'events',text:'仅是可能的关联',refs:['E1']}];
    const msg = messagesFor(snap);
    assert.match(msg.user,/假设/);
    assert.match(msg.user,/盘后/);
    assert.match(msg.user,/无权限/);
    assert.doesNotMatch(msg.user,/news\.example|visitor-only/);
    assert.throws(()=>parseFindings(JSON.stringify({findings:[{...findings[0],refs:['M1','E1']},findings[1]]}),snap));
    return parseFindings(JSON.stringify({findings}),snap);
  }},()=>now);
  const p = new URLSearchParams({id,code});
  const [a,b] = await Promise.all([service.events(p),service.events(p)]);
  assert.equal(loads,1);
  assert.equal(models,0);
  assert.equal(a.snapshot.id,b.snapshot.id);
  assert.notEqual(a.snapshot.id,id);
  assert.equal(a.snapshot.events?.originalId,id);
  assert.equal(a.snapshot.captured,now);
  assert.match(a.snapshot.evidence.find(e=>e.url)!.source,/盘后/);
  assert.equal((await service.index()).history[0].stock,code);
  const report = await service.generate(new URLSearchParams({id:a.snapshot.id,model:'mock'}));
  assert.equal(models,1);
  assert.equal(report.reports.length,1);
  assert.deepEqual((await service.view(p)).snapshot,snapshot);
  assert.equal((await service.view(p)).reports.length,0);
  const refreshed = await service.events(new URLSearchParams({id:a.snapshot.id,code}));
  assert.equal(refreshed.snapshot.id,a.snapshot.id);
  assert.equal(refreshed.reports.length,1);
  assert.equal(loads,2);
});
