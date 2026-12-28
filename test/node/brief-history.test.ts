import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot, type ReadSource} from '../../server/brief-snapshot.ts';
import {archive, closeTime} from '../../server/close-store.ts';
import {messagesFor} from '../../server/brief-model.ts';
import {baseCode} from '../../src/shared/rotation.ts';
import {stylePairs, type StyleData} from '../../src/shared/style-data.ts';
import type {BoardStats, MarketData, MarketSnapshot} from '../../src/shared/types.ts';

const date = '2026-12-25', now = closeTime(date) + 60000;
const dates = Array.from({length: 65}, (_, i) => new Date(now - (64 - i) * 86400000))
  .filter(d => d.getUTCDay() % 6 !== 0).map(d => d.toISOString().slice(0, 10));
const prev = dates.at(-2)!;
const board = (d: string): BoardStats => ({date:d, timestamp:closeTime(d), highest:d === date ? 3 : 5,
  sealed:42, opened:18, sealRate:.7, touched:60, levels:[]});
const market = (d: string): MarketSnapshot => ({date:d, calendarVerified:true, timestamp:closeTime(d),
  universe:100, total:100, up:d === date ? 40 : 55, down:d === date ? 60 : 45, flat:0,
  turnover:null, median:0, bins:[]});
function styles(): StyleData {
  const prices: StyleData['prices'] = {};
  for (const {a,b} of stylePairs) {
    prices[a] = dates.map((d,i) => d === date ? 99 : i === dates.length - 21 ? 105 : 100);
    prices[b] = dates.map(d => d === date ? 98 : 100);
  }
  return {dates, prices};
}
function source(fetchDay: (d:string) => unknown, saved: (d:string) => unknown, industry?:MarketData): ReadSource {
  return async <T>(name:string, p?:Record<string,string>) => {
    if (name === 'styles') return styles() as T;
    if (name === 'sentiment') return {board:board(date),market:market(date)} as T;
    if (name === 'saved/breadth') return saved(p!.date) as T;
    if (name === 'close/board') return fetchDay(p!.date) as T;
    if (name === 'industry') return industry as T;
    return null as T;
  };
}

test('cycle freezes thirty sessions, reuses valid closes and never sends the timeline to the model', async () => {
  const requests:string[] = [];
  const prices = dates.map(() => 100);
  const data:MarketData = {dates, expectedDate:date, calendarVerified:true,
    sectorNames:{a:'甲',b:'乙'}, prices:{[baseCode]:prices,a:[...prices.slice(1),101],b:prices},
    turnovers:{a:[...prices.slice(1),75],b:[...prices.slice(1),null]}};
  const read = source(d => {requests.push(d);return board(d);}, d => d === prev ? {market:market(d),board:board(d)} : null, data);
  const s = await buildSnapshot(read, () => now);
  assert.equal(s.rules, 'close-v2');
  assert.deepEqual(s.cycle!.map(d => d.date), dates.slice(-30));
  assert.deepEqual(requests, dates.slice(-31,-2).reverse());
  assert.equal(s.cycle!.at(-2)?.breadth,.55);
  assert.equal(s.cycle!.at(-3)?.breadth,null);
  assert.match(s.evidence.find(e=>e.id==='S1')!.value,/跌幅较小/);
  assert.match(s.evidence.find(e=>e.id==='D0')!.detail,/红利占优.*科技占优/);
  assert.match(s.evidence.find(e=>e.id==='R2')!.value,/1 \/ 1/);
  assert.match(s.evidence.find(e=>e.id==='R2')!.detail,/甲.*0.75/);
  for (const id of ['R4','R5','M4']) assert.ok(s.evidence.some(e=>e.id===id),id);
  assert.deepEqual(Object.keys(JSON.parse(messagesFor(s).user)), ['date','evidence','warnings']);
  const changed = await buildSnapshot(source(d => ({...board(d),sealed:d===dates.at(-10)?19:42}),
    d => d === prev ? {market:market(d),board:board(d)} : null, data), () => now);
  assert.notEqual(s.id,changed.id);
});

test('gaps do not shift dates, intraday or mismatched records are rejected, rate limit stops backfill',async () => {
  const requests:string[] = [];
  const s = await buildSnapshot(source(d => {
    requests.push(d);
    if (d === prev) throw Object.assign(Error('not ready'),{fuyaoCode:3002});
    if (d === dates.at(-3)) return board(date);
    if (d === dates.at(-4)) return {...board(d),timestamp:now+1};
    throw Object.assign(Error('limited'),{fuyaoCode:4001});
  }, d => ({board:{...board(d),timestamp:closeTime(d)-1},market:{...market(d),timestamp:now}})), () => now);
  assert.deepEqual(requests,dates.slice(-5,-1).reverse());
  assert.ok(s.cycle!.slice(0,-1).every(d => d.phase === null && d.breadth === null && d.sealed === null));
  assert.ok(s.warnings.some(w => w.includes('停止补取')));
  assert.ok(!s.evidence.some(e=>e.id==='R4'||e.id==='R5'));
});

test('only validated historical boards can become reusable daily files',async () => {
  const keys:string[] = [];
  const saved = archive({keys:async()=>keys, read:async()=>null, save:async key=>{keys.push(key);}});
  await saved.board(prev,{...board(prev),timestamp:now},now);
  await saved.board(date,board(date),now);
  await assert.rejects(saved.board(prev,board(date),now));
  await assert.rejects(saved.board(prev,{...board(prev),timestamp:now+1},now));
  await assert.rejects(saved.board(prev,{...board(prev),timestamp:closeTime(prev)-1},now));
  assert.deepEqual(keys,['board-'+prev]);
});

test('a pre-close sync finishing after the close cannot save a stale cycle as the newest snapshot',async () => {
  let clock = closeTime('2026-12-28') - 1;
  const read:ReadSource = async <T>(name:string, p?:Record<string,string>) => {
    if (name === 'styles') return styles() as T;
    if (name === 'close/board') {
      if (p!.date === prev) clock++;
      return board(p!.date) as T;
    }
    return null as T;
  };
  await assert.rejects(buildSnapshot(read,()=>clock),/收盘窗口已切换/);
});

test('offline daily board archive restores the same cycle without extra statistics calls or inferred breadth',async () => {
  const clock = closeTime('2026-12-28') - 3600000, requested:string[] = [];
  const read = (cached:boolean):ReadSource => async <T>(name:string, p?:Record<string,string>) => {
    if (name === 'styles') return styles() as T;
    if (cached && name === 'saved/board') return board(p!.date) as T;
    if (name === 'close/board') {
      requested.push(p!.date);
      return {...board(p!.date),timestamp:clock} as T;
    }
    return null as T;
  };
  const initial = await buildSnapshot(read(false),()=>clock);
  assert.equal(requested.length, 31);
  requested.length = 0;
  const cached = await buildSnapshot(read(true),()=>clock);
  assert.deepEqual(requested,[]);
  assert.equal(cached.id,initial.id);
  assert.ok(cached.cycle!.every(d=>d.breadth===null));
});
