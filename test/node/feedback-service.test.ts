import test from 'node:test';
import assert from 'node:assert/strict';
import {loadFeedback} from '../../server/feedback.ts';
import {sharedTape} from '../../server/market-feed.ts';
import {demoPools} from '../../src/shared/limit-pools.ts';
import type {GetJson} from '../../server/providers.ts';
import {industryDetail} from '../../server/industry.ts';

const date = '2026-12-07', previous = '2026-12-04', beforePrevious = '2026-12-03';
const now = Date.parse(date + 'T15:30:00+08:00');
const ok = (data: unknown) => ({code: 0, data});
const source = () => {
  const dates = [beforePrevious, previous, date];
  const tape = sharedTape('test', async url => url.includes('trading-days')
    ? ok({item: dates.map(date => ({date}))})
    : ok({timestamp: now, total: 3, item: [
      {thscode: '600001.SH', price_change_ratio_pct: 0, volume: 1, turnover: 100},
      {thscode: '600011.SH', price_change_ratio_pct: -1, volume: 1, turnover: 200},
      {thscode: '600012.SH', price_change_ratio_pct: 5, volume: 1, turnover: 700}
    ]}));
  return {
    tape,
    pool: async (day: string, kind: 'up'|'break'|'down') => {
      assert.equal(day, kind === 'down' ? date : previous);
      const pool = demoPools(day)[kind];
      if (kind === 'down') pool.items[0].thscode = '600001.SH';
      return pool;
    },
    ladder: async () => ({timestamp: now, days: dates.reverse().map(d => ({
      date: d, stocks: d === beforePrevious ? [
        {code: '600012.SH', name: '断板', level: 3, next: false},
        {code: '600013.SH', name: '未知', level: 2, next: null},
        {code: '600014.SH', name: '晋级', level: 2, next: true}
      ] : []
    }))})
  };
};

test('Feedback uses the prior session, joins by code, keeps zero and only counts confirmed breaks', async () => {
  const sources = source();
  const get: GetJson = async raw => {
    const url = new URL(raw);
    assert.equal(url.pathname, '/api/a-share/auction/snapshot');
    assert.equal(url.searchParams.get('stage'), 'final');
    assert.equal(url.searchParams.get('thscodes')?.split(',').length, 6);
    return ok({timestamp: now, auction_phase: 'final', data_status: 'ready',
      item: [{thscode: '000002.SZ', auction_pct: 0, auction_volume: 10},
        {thscode: '600001.SH', auction_pct: 1.45, auction_volume: 20}]});
  };
  const result = await loadFeedback('test', date, sources, get, now);
  assert.equal(result.previous, previous);
  assert.equal(result.sealed?.[0].auction, 1.45);
  assert.equal(result.sealed?.[1].auction, 0);
  assert.equal(result.sealed?.[1].change, null);
  assert.equal(result.sealed?.[0].change, 0);
  assert.equal(result.sealed?.[0].down, true);
  assert.equal(result.sealed?.[1].down, false);
  assert.equal(result.broken?.[0].change, -1);
  assert.deepEqual(result.failed?.map(s => s.change), [5]);
  const details = await industryDetail('test', 'ti881101', sources.tape, async () =>
    ok({item: [{thscode:'600001.SH', name:'甲'}, {thscode:'600011.SH', name:'乙'}]}));
  assert.equal(details.marketShare, 0.3);
});

test('Feedback rejects stale or unverified snapshots and avoids auctions on a different date', async () => {
  const sources = source();
  let calls = 0;
  const get: GetJson = async () => { calls++; throw Error('unexpected'); };
  await assert.rejects(loadFeedback('test', previous, sources, get, now), /变化|核实/);
  const tape = await sources.tape();
  await assert.rejects(loadFeedback('test', date, {...sources, tape: async () => ({
    ...tape, market:{...tape.market, calendarVerified:false}
  })}, get, now), /核实/);
  const result = await loadFeedback('test', date, sources, get, now + 86400000);
  assert.equal(calls, 0);
  assert.equal(result.sealed?.[0].auction, null);
  assert.match(result.warnings.join(' '), /历史竞价/);
});

test('Feedback splits auctions into batches of 100 and tolerates unavailable pools without inventing results', async () => {
  const sources = source();
  const batches: number[] = [];
  const result = await loadFeedback('test', date, {...sources, pool: async (day, kind) => {
    if (kind !== 'up') throw Error('no pool');
    const pool = demoPools(day).up;
    if (pool.kind !== 'up') throw Error();
    pool.items = Array.from({length:101}, (_, i) => ({...pool.items[0], thscode:(600001+i) + '.SH'}));
    return {...pool, total:101};
  }}, async raw => {
    const codes = new URL(raw).searchParams.get('thscodes')!.split(',');
    batches.push(codes.length);
    return ok({timestamp: now, data_status:'ready', auction_phase:'final',
      item:codes.map(thscode => ({thscode, auction_pct:2, auction_volume:10}))});
  }, now);
  assert.deepEqual(batches, [100,1]);
  assert.equal(result.sealed?.[100].auction, 2);
  assert.equal(result.broken, null);
  assert.equal(result.sealed?.[0].down, null);
  assert.doesNotMatch(JSON.stringify(result), /no pool/);
  const unready = await loadFeedback('test', date, sources, async () => ok({timestamp:now, data_status:'not_ready'}), now);
  assert.equal(unready.sealed?.[0].auction, null);
  assert.match(unready.warnings.join(' '), /尚未就绪/);
  await assert.rejects(loadFeedback('test', date, sources, async () => ({code:4001}), now), /限流/);
});
