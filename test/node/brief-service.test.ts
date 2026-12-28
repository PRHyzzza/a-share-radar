import test, {type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {archive, closeTime, localFiles} from '../../server/close-store.ts';
import {buildSnapshot, type ReadSource} from '../../server/brief-snapshot.ts';
import {briefService} from '../../server/brief-service.ts';
import {createServer} from '../../server/index.ts';
import {stylePairs, type StyleData} from '../../src/shared/style-data.ts';
import {demoFeedback} from '../../src/shared/feedback.ts';
import {temperatureReason} from '../../src/shared/sentiment-stats.ts';
import type {SentimentPayload, BoardStats} from '../../src/shared/types.ts';

const day = '2026-12-25', next = '2026-12-28', at = closeTime(day) + 10000;
const board: BoardStats = {date: day, timestamp: at, sealed: 8, opened: 2, highest: 4, touched: 10, sealRate: .8, levels: []};
const mood: SentimentPayload = {board, warnings: [], market: {
  calendarVerified: true, timestamp: at, date: day, total: 10, up: 3, down: 6, flat: 1,
  median: -.6, universe: 12, turnover: 250000000, bins: [], turnoverCoverage: {total: 10, valid: 10}
}};
function style(): StyleData {
  const dates = ['2026-12-18','2026-12-21','2026-12-22','2026-12-23','2026-12-24',day];
  const prices: StyleData['prices'] = {};
  for (const {a,b} of stylePairs) {
    prices[a] = [100,100,100,100,100,102];
    prices[b] = [100,100,100,100,100,101];
  }
  return {dates, prices};
}
const reader = (data: Record<string, unknown>): ReadSource => async <T>(name: string) => data[name] as T;
async function folder(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'brief-test-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

test('pre-open market rows cannot produce a temperature even with a valid seal rate', () => {
  const timestamp = Date.parse(day + 'T09:24:59+08:00');
  assert.match(temperatureReason({...board,timestamp}, {...mood.market!,timestamp})!, /盘前/);
  assert.equal(temperatureReason({...board,timestamp:timestamp+1000}, {...mood.market!,timestamp:timestamp+1000}),null);
});

test('snapshot validates the close, coverage, amount units and each independent source', async () => {
  const data = {styles: style(), sentiment: mood, 'sentiment/feedback': demoFeedback(day),
    radar: {date: day, dailyDate: day, ready: [at, at, at], up: [], broken: [], rows: [
      {code:'ti123456', kind:'industry', name:'行业甲', up:['a'], broken:[], sealRate:1, delta:null}
    ], unmatched:{industry:0, cn_concept:0}}};
  const s = await buildSnapshot(reader(data), () => at);
  assert.match(s.evidence.find(e => e.id === 'M2')!.detail, /温度 50 .*2.50 亿元 .*10\/10/);
  assert.ok(s.evidence.some(e => e.id === 'M3'));
  assert.ok(s.evidence.some(e => e.id === 'I1'));
  assert.ok(s.warnings.some(w => w.includes('个股池家数不同')));
  const partial = await buildSnapshot(reader({...data,
    sentiment: {board: {...board, date: next}, market: {...mood.market, earliestTimestamp: closeTime(day) - 1}},
    radar: {...data.radar, ready:[at, at + 1000, at]}}), () => at);
  assert.equal(partial.evidence.some(e => e.area === 'market' || e.area === 'themes'), false);
  await assert.rejects(buildSnapshot(reader(data), () => closeTime(day) - 1), /尚未收盘/);
  for (const arr of Object.values(data.styles.prices)) arr[5] = null;
  await assert.rejects(buildSnapshot(reader(data), () => at), /缺失/);
});

test('pre-open uses dated statistics and archived membership only, never current quotes', async () => {
  const seen: string[] = [];
  const current = closeTime(next) - 7*3600000;
  const read: ReadSource = async <T>(name: string, p?: Record<string,string>) => {
    seen.push(name);
    if (name === 'styles') return style() as T;
    if (name === 'close/board') {
      if (p?.date && style().dates.includes(p.date))
        return {...board, date: p.date, timestamp:current} as T;
    }
    return null as T;
  };
  const s = await buildSnapshot(read, () => current);
  assert.equal(s.date, day);
  assert.deepEqual(s.cycle?.map(d => d.sealed), style().dates.map(() => board.sealed));
  assert.ok(s.evidence.some(e => e.id === 'M1'));
  assert.ok(!seen.includes('sentiment') && !seen.includes('radar'));
  assert.ok(!s.evidence.some(e => e.id === 'M2'));
  const stopped: string[] = [];
  await buildSnapshot(async <T>(name:string) => {
    stopped.push(name);
    if (name === 'styles') return style() as T;
    throw Object.assign(Error('limit'), {fuyaoCode:4001});
  }, () => at);
  assert.deepEqual(stopped.filter(name=>!name.startsWith('saved/')), ['styles','sentiment']);
});

test('snapshot and report reuse, explicit revisions, failure recovery and precise next trading day', async t => {
  const files = localFiles(await folder(t));
  const data = style();
  let calls = 0, now = at;
  const service = briefService(files, reader({styles:data, sentiment:mood}), {models:['mock'], run: async () => {
    calls++;
    if (calls > 2) throw Error('模型超时');
    return [{area:'style', text:'红利占优', refs:['S1']}];
  }}, () => now);
  const original = await service.snapshot();
  now++;
  assert.deepEqual(await service.snapshot(),original);
  const p = new URLSearchParams({id: original.snapshot.id, model:'mock', again:'0'});
  await Promise.all([service.generate(p),service.generate(p)]);
  await service.generate(p);
  assert.equal(calls,1);
  p.set('again','1');
  now++;
  const revised = await service.generate(p);
  assert.equal(revised.reports.length,2);
  assert.equal(revised.reports[0].generated,now);
  await assert.rejects(service.generate(p),/超时/);
  assert.deepEqual(await service.view(p),revised);
  await assert.rejects(service.check(p),/尚未收盘/);
  data.dates.push(next, '2026-12-29');
  for (const [i,{a,b}] of stylePairs.entries()) {
    data.prices[a].push([103,100,null][i],90);
    data.prices[b].push(101,110);
  }
  now=closeTime('2026-12-29');
  const checked = await service.check(p);
  assert.equal(checked.check?.date,next);
  assert.deepEqual(checked.check?.results.map(r => r.met),[true,false,null]);
  assert.deepEqual(checked.snapshot,original.snapshot);
  data.prices[stylePairs[0].a][6]=90;
  data.prices[stylePairs[2].a][6]=101;
  assert.deepEqual((await service.check(p)).check?.results.map(r => r.met), [true,false,false]);
  assert.equal((await service.index()).history.length,1);
  await assert.rejects(files.read('../secret'), /无效/);
});

test('late snapshot cannot be validated against an already open session', async t => {
  const data = style();
  let now = closeTime(next) - 4*3600000;
  const service = briefService(localFiles(await folder(t)), reader({styles:data}), undefined, () => now);
  const view = await service.snapshot();
  data.dates.push(next);
  now = closeTime(next);
  await assert.rejects(service.check(new URLSearchParams({id:view.snapshot.id})), /事后验证/);
});

test('archive requires the actual date and closed observations; zero auction is preserved', async t => {
  const files = localFiles(await folder(t)), saved = archive(files);
  await saved.breadth({...mood,market:{...mood.market!,calendarVerified:false}},at);
  await saved.breadth({...mood,market:{...mood.market!,earliestTimestamp:closeTime(day)-1}},at);
  assert.deepEqual(await files.keys(), []);
  await saved.breadth(mood,at);
  const result = await saved.history({days:[board,{...board,date:next}]});
  assert.deepEqual(result.temperatures,{[day]:50});
  const detail = {date:day,verified:true,timestamp:at,members:[],total:0,up:0,median:null,concentration:null,marketShare:null};
  await saved.members('ti123456',detail,closeTime(next));
  assert.equal(await files.read('members-'+day+'-ti123456'),null);
  await saved.members('ti123456',detail,at);
  assert.deepEqual(await files.read('members-'+day+'-ti123456'),detail);
  const feed = demoFeedback(day);
  feed.sealed![0].auction=0;
  await saved.auction(feed,at);
  const blank = {...feed, sealed:feed.sealed!.map(row => ({...row,auction:null}))};
  assert.equal((await saved.auction(blank,closeTime(next))).sealed![0].auction,0);
  assert.equal((await saved.auction({...blank,previous:'2026-12-23'},closeTime(next))).sealed![0].auction,null);
});

test('brief routes require same origin; concept pool normalizes order and rejects invalid codes', async t => {
  const requests:string[] = [];
  const app = createServer(new Map([['radar/rotation', (p:URLSearchParams) => {
    requests.push(p.toString()); return {};
  }]]), {storeDir:await folder(t),model:{models:['mock'],run:async()=>[]}});
  app.listen(0,'127.0.0.1');
  await once(app,'listening');
  t.after(()=>{app.close();});
  const address=app.address();
  assert.ok(address && typeof address === 'object');
  const origin='http://127.0.0.1:'+address.port;
  const post=(p:string, from=origin)=>fetch(origin+'/api/'+p,{method:'POST',headers:{origin:from,'X-Market-Action':'sync'}});
  assert.equal((await post('brief/generate','https://example.org')).status,403);
  assert.equal((await post('brief/view?id=../secret')).status,400);
  assert.equal((await post('close/board')).status,404);
  assert.equal((await post('close/events')).status,404);
  const events = 'brief/events?id=' + 'a'.repeat(32);
  for (const suffix of ['', '&code=600001', '&code=600001.SH&date=2026-12-25', '&code=600001.SH&code=600001.SH'])
    assert.equal((await post(events+suffix)).status,400);
  assert.equal((await post(events+'&code=600001.SH','https://example.org')).status,403);
  assert.deepEqual(await (await post('brief/index')).json(),{history:[],models:['mock']});
  for (const codes of ['ti123456,ti123456','sh000300','ti123456&date=2026-12-25',Array.from({length:10},(_,i)=>'ti10000'+i).join(',')])
    assert.equal((await post('radar/rotation?codes='+codes)).status,400);
  for (const codes of ['ti123456,ti234567','ti234567,ti123456'])
    assert.equal((await post('radar/rotation?codes='+codes)).status,200);
  assert.deepEqual(requests,['codes=ti123456%2Cti234567']);
});
