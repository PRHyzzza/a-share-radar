import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer, type Loader} from '../../server/index.ts';
import {radar, conceptCatalog} from '../../server/radar.ts';
import {loadGroups} from '../../server/radar-groups.ts';
import type {GetJson} from '../../server/providers.ts';
import {demoPools} from '../../src/shared/limit-pools.ts';
import type {LimitPoolPayload} from '../../src/shared/limit-pools.ts';

const today = '2026-12-28', previous = '2026-12-25';
const time = (h: string) => Date.parse(today + 'T' + h + ':00+08:00');
const get: GetJson = async raw => {
  const url = new URL(raw);
  if (url.pathname.endsWith('limit-up-statistics')) return {code: 0, data: {
    trade_date: today, timestamp: time('10:00'), page_boards: [], exact_boards: [],
    open_stock_count: 4, limit_up_stock_count: 5, touched_limit_up_stock_count: 9, seal_rate: 5 / 9
  }};
  if (url.pathname.endsWith('trading-days')) return {code: 0, data: {item: [{date: today}, {date: previous}]}};
  assert.ok(url.pathname.endsWith('ths-index-list-by-stock'));
  return {code: 0, data: {item: url.searchParams.get('thscode')!.split(',').map(thscode => ({
    thscode, index_list: [{name: '行业甲', type: 'industry', thscode: '881101.TI'}]
  }))}};
};

test('radar keeps Monday stock pools separate from Friday closes and uses stock totals', async () => {
  const calls: string[] = [];
  const data = await radar('k', async (day, kind) => {
    calls.push(day + kind);
    return demoPools(day)[kind];
  }, get, time('14:59'));
  assert.deepEqual(calls, [today + 'up', today + 'break', previous + 'up']);
  assert.equal(data.dailyDate, previous);
  assert.equal(data.previous, previous);
  assert.equal(data.rows[0].sealRate, 6 / 10);
  assert.equal(data.rows[0].delta, 0);
  assert.match(data.warnings.join(''), /家数不同/);
});

test('a stock moving between pools during sequential fetches is kept only in the newer pool', async () => {
  const base = demoPools(today);
  const moving = (base.up as Extract<LimitPoolPayload, {kind: 'up'}>).items[0];
  const broken = (base.break as Extract<LimitPoolPayload, {kind: 'break'}>).items;
  const pools = (upAt: string, breakAt: string) => async (day: string, kind: 'up' | 'break'): Promise<LimitPoolPayload> => {
    if (day !== today) return demoPools(day)[kind];
    if (kind === 'up') return {...base.up, kind: 'up', timestamp: time(upAt)} as LimitPoolPayload;
    return {...base.break, kind: 'break', timestamp: time(breakAt),
      items: [...broken, {...broken[0], thscode: moving.thscode, name: moving.name}]} as LimitPoolPayload;
  };

  const staleUp = await radar('k', pools('10:00', '10:01'), get, time('14:59'));
  assert.ok(!staleUp.up.some(s => s.thscode === moving.thscode));
  assert.ok(staleUp.broken.some(s => s.thscode === moving.thscode));
  assert.match(staleUp.warnings.join(''), /重复个股/);

  const freshUp = await radar('k', pools('10:02', '10:01'), get, time('14:59'));
  assert.ok(freshUp.up.some(s => s.thscode === moving.thscode));
  assert.ok(!freshUp.broken.some(s => s.thscode === moving.thscode));
});

test('missing yesterday never becomes a zero count, failed cross-day validation stops bad data', async () => {
  const data = await radar('k', async (day, kind) => {
    if (day === previous) throw Error('不可用');
    return demoPools(day)[kind];
  }, get, time('15:01'));
  assert.equal(data.dailyDate, today);
  assert.equal(data.previous, null);
  assert.equal(data.rows[0].delta, null);
  assert.match(data.warnings.join(''), /上一交易日/);
  await assert.rejects(radar('k', async (_, kind) => demoPools(previous)[kind], get, time('14:59')), /日期不一致/);
  await assert.rejects(loadGroups('k', today, [], [], {date: today, up: []}, get), /上一交易日/);
});

test('catalog requests only concepts, strips extra fields and rejects duplicate codes', async () => {
  const row = {thscode: '885123.TI', name: ' 测试 ', extra: 'unused'};
  const result = await conceptCatalog('k', async raw => {
    assert.equal(new URL(raw).searchParams.get('tag'), 'cn_concept');
    return {code: 0, data: {item: [row]}};
  });
  assert.deepEqual(result, [{code: 'ti885123', name: '测试', kind: 'cn_concept'}]);
  await assert.rejects(conceptCatalog('k', async () => ({code: 0, data: {item: [row, row]}})), /重复/);
});

test('radar HTTP rejects malformed queries and merges equivalent concurrent metric batches', async t => {
  let count = 0;
  const app = createServer(new Map<string, Loader>([['radar/metrics', () => ++count], ['radar', () => ++count]]));
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const address = app.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  const post = (path: string) => fetch(origin + '/api/radar' + path, {
    method: 'POST', headers: {origin, 'X-Market-Action': 'sync'}
  });
  for (const path of ['?date=' + today, '/metrics?codes=ti881101', '/metrics?date=' + today + '&codes=ti881101,ti881101',
    '/metrics?date=2026-02-29&codes=ti881101', '/metrics?date=' + today + '&codes=000300.SH',
    '/metrics?date=' + today + '&codes=' + Array.from({length: 10}, (_, i) => 'ti88110' + i).join(',')])
    assert.equal((await post(path)).status, 400);
  const replies = await Promise.all([post('/metrics?date=' + today + '&codes=ti881101,ti881102'),
    post('/metrics?codes=ti881102,ti881101&date=' + today)]);
  assert.deepEqual(await Promise.all(replies.map(r => r.json())), [1, 1]);
  assert.equal(count, 1);
});
