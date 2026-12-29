import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {CheckResult, CloseSnapshot, Report, StyleCall} from '../../src/shared/brief.ts';
import {compare, type Sample} from '../../src/shared/verification.ts';
import {messagesFor, parseFindings, promptVersion} from '../../server/brief-model.ts';
import {briefService} from '../../server/brief-service.ts';
import {closeTime, localFiles} from '../../server/close-store.ts';
import {nextCheck, originals, samplesFor} from '../../server/brief-verification.ts';
import type {StyleData} from '../../src/shared/style-data.ts';

const date = '2026-05-08', next = '2026-05-11';
const captured = closeTime(date), now = closeTime(next), cutoff = Date.parse(next+'T09:15:00+08:00');
const snap: CloseSnapshot = {
  date, captured, id:'a'.repeat(32), rules:'close-v3', warnings:[],
  evidence:[{id:'S1',area:'style',label:'红利与科技',value:'红利占优',detail:'',source:'日线'}],
  watches:[{a:'a', b:'b', label:'红利与科技', sign:1, evidence:'S1'}]
};
const finding = {area:'style' as const, text:'红利领先', refs:['S1']};
function report(model:string, generated:number, call:StyleCall): Report {
  return {model, date, generated, id:model+'-'+generated, snapshotId:snap.id, prompt:promptVersion,
    findings:[{...finding,calls:{S1:call}}]};
}
const check: CheckResult = {snapshotId:snap.id,checked:now,date:next,results:[{gap:-2,met:false}]};
const eventSnap = {...snap,id:'e'.repeat(32),events:{
  code:'600001.SH',originalId:snap.id,originalCaptured:captured,cutoff:captured,coverage:[]}};
const style: StyleData = {dates:['2026-04-29','2026-04-30','2026-05-05','2026-05-06','2026-05-07',date,next],
  prices:{a:[100,100,100,100,100,120,110], b:[100,100,100,100,100,100,100]}};

test('v5 限定风格判断的证据、枚举及数量，事件版无判断，旧文字不解析为方向', () => {
  assert.match(messagesFor(snap).system,/calls.*S1/);
  assert.doesNotMatch(messagesFor(eventSnap).system,/calls/);
  const json = (f:unknown) => JSON.stringify({findings:[f]});
  for (const calls of [undefined,{},null,{S2:'continue'},{S1:'continue',S2:'break'},{S1:1},{S1:'constructor'}])
    assert.throws(()=>parseFindings(json({...finding,calls}),snap),/判断/);
  const f = {...finding,calls:{S1:'skip'}};
  assert.deepEqual(parseFindings(json(f),snap),[f]);
  assert.throws(()=>parseFindings(json(f),eventSnap),/字段/);
  assert.deepEqual(parseFindings(json(finding),eventSnap),[finding]);
  const old = {...report('A',captured,'break'),prompt:'close-brief-v4',findings:[finding]};
  assert.deepEqual(samplesFor(snap,[old],check,now)[0].calls,[]);
});

test('每日固定原快照和各模型首版，排除错日、未来、事件及竞价边界，不用新版本替换弃权', () => {
  const later = {...snap,id:'b'.repeat(32),captured:captured+5000};
  assert.deepEqual(originals([eventSnap,later,snap,{...snap,date:next,captured:now+1}],now),[snap]);
  const reports = [report('A',cutoff-1,'continue'),report('A',captured,'skip'),report('B',cutoff,'break'),
    report('C',captured-1,'continue'),report('D',now+1,'continue'),report('E',cutoff-1,'break'),
    {...report('F',captured,'break'),date:next},{...report('G',captured,'continue'),snapshotId:later.id}];
  const row = samplesFor(snap,reports,check,now)[0];
  assert.deepEqual(row.calls,[{model:'A',reportId:reports[1].id,call:'skip'},
    {model:'B',reportId:reports[2].id,call:'late'},{model:'E',reportId:reports[5].id,call:'break'}]);
  assert.equal(row.actual,false);
  assert.equal(compare([row],['A','E']).matched.length,0);
  assert.equal(compare([row],['B','E']).matched.length,0);
  assert.equal(compare([row],['E']).scores[1].hit,1);
  for (const bad of [null,{...check,date},{...check,snapshotId:later.id},{...check,checked:now+1},
    {...check,checked:now-1},{...check,results:[{gap:null,met:false}]},{...check,results:[{gap:1,met:false}]}])
    assert.equal(samplesFor(snap,reports,bad,now)[0].actual,null);
  assert.equal(samplesFor({...snap,captured:cutoff},reports,check,now)[0].actual,null);
  assert.throws(()=>nextCheck({...snap,captured:cutoff},null,style,now),/竞价/);
  assert.throws(()=>nextCheck(snap,null,style,now-1),/尚未收盘/);
  assert.throws(()=>nextCheck(snap,{...check,date:'2026-05-12'},style,now),/不一致/);
});

test('仅共同样本进入混淆矩阵；未验证、误报与误报占比分母各自独立', () => {
  const sample = (actual:boolean|null, a:StyleCall, b?:StyleCall):Sample =>
    ({date,id:snap.id,label:'风格',next,actual,calls:[{model:'A',reportId:'a',call:a},...(b?[{model:'B',reportId:'b',call:b}]:[])]});
  const rows = [sample(true,'continue','break'),sample(false,'continue','break'),sample(false,'break','continue'),
    sample(true,'break','continue'),sample(false,'break','break'),sample(true,'skip','break'),
    sample(null,'continue','continue'),sample(false,'break')];
  const {matched,scores,unverified} = compare(rows,['A','B']);
  assert.deepEqual(matched,rows.slice(0,5));
  assert.equal(unverified,3/8);
  assert.deepEqual(scores.map(s=>[s.hit,s.falseRate,s.falseShare]),[[2/5,1,3/5],[3/5,1/3,1/2],[3/5,1/3,1/2]]);
  assert.equal(compare(rows,['A']).matched.length,6);
  assert.equal(compare(rows,['B']).matched.length,6);
  const single = compare(rows.slice(0,1),['B']).scores[1];
  assert.equal(single.hit,0);
  assert.equal(single.falseRate,null);
  assert.equal(single.falseShare,null);
  assert.equal(compare([],['B']).unverified,null);
  assert.equal(compare(rows,[]).scores[0].hit,null);
});

test('批量补验共用一次日线，缺价保留，真零按持平处理，已知结果与原快照均保持不变', async t => {
  const dir = await mkdtemp(join(tmpdir(),'jw-history-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const files = localFiles(dir);
  const prior = {...snap,id:'b'.repeat(32),date:'2026-05-07',captured:closeTime('2026-05-07')};
  for (const s of [snap,eventSnap,prior]) await files.save('snap-'+s.id,s);
  const r = report('A',cutoff-1,'break');
  await files.save('report-'+snap.id+'-a',r);
  const data = structuredClone(style);
  data.prices.a[6]=null;
  let requests = 0;
  const service=briefService(files,async <T>(source:string)=>{
    assert.equal(source,'styles'); requests++; return data as T;
  },{models:[],run:async()=>{throw Error('unexpected model');}},()=>now);
  assert.equal((await service.history()).samples.length,2);
  assert.equal(requests,0);
  const [a,b] = await Promise.all([service.verify(),service.verify()]);
  assert.deepEqual(a,b);
  assert.equal(requests,1);
  assert.deepEqual(a.samples.map(s=>s.actual),[null,true]);
  data.prices.a[6]=100;
  data.prices.a[5]=90;
  const filled = await service.verify();
  assert.deepEqual(filled.samples.map(s=>s.actual),[false,true]);
  assert.equal(compare(filled.samples,['A']).scores[1].hit,1);
  assert.equal(requests,2);
  assert.deepEqual(await service.verify(),filled);
  assert.equal(requests,2);
  assert.equal(await files.read('check-'+eventSnap.id),null);
  assert.deepEqual(await files.read('snap-'+snap.id),snap);
  assert.deepEqual(await files.read('report-'+snap.id+'-a'),r);
});
