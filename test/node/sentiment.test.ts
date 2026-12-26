import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {boards, breadth} from '../../src/shared/sentiment-stats.ts';
import {sentiment, history} from '../../server/market-feed.ts';
import {createServer} from '../../server/index.ts';
import type {GetJson} from '../../server/providers.ts';

const now = Date.parse('2026-12-08T15:30:00+08:00');
const b = {
  timestamp: now, trade_date: '2026-12-08', seal_rate: 0.6, limit_up_stock_count: 6,
  open_stock_count: 4, touched_limit_up_stock_count: 10, page_boards: [
    {board_level: 'one', stock_count: 3, promotion_rate: null},
    {board_level: 'two', stock_count: 2, promotion_rate: 0},
    {board_level: 'five_plus', stock_count: 1, promotion_rate: 0.5}
  ], exact_boards: [{board_num: 7, stock_count: 1}, {board_num: 9, stock_count: 0}]
};
const ok = (data: unknown) => ({code: 0, data});
const row = (v: number | null, i: number) => ({thscode: i + '.SH', volume: 120, price_change_ratio_pct: v, turnover: 123});
const market = {total: 4, item: [-3, 0, 1, 7].map(row), timestamp: now};
const boardPath = '/api/a-share/special-data/limit-up-statistics';
const pricePath = '/api/a-share/prices/snapshot';
const calendarPath = '/api/a-share/calendar/trading-days';

test('Board tiers preserve nulls, true zero, decimal rates and exact heights', () => {
  const out = boards(b);
  assert.equal(out.sealRate, .6);
  assert.deepEqual(out.levels.map(l => l.rate), [null, 0, null, null, .5]);
  assert.deepEqual(out.levels.map(l => l.count), [3, 2, null, null, 1]);
  assert.equal(out.highest, 7);
  assert.equal(boards({...b, exact_boards: []}).highest, null);
  assert.equal(boards({...b, seal_rate: null}).sealRate, null);
  for (const bad of [{trade_date: '2026-02-30'}, {seal_rate: 72}, {open_stock_count: -2}, {page_boards: [b.page_boards[0], b.page_boards[0]]}])
    assert.throws(() => boards({...b, ...bad}));
});

test('Distribution endpoints are symmetric. Exclude suspensions and avoid duplicate volume', () => {
  const rows = [-7, -5, -3, -1, 0, .01, 3, 5, 7].map(row);
  const out = breadth([...rows, rows[3], {...row(7, 9), volume: 0}, row(null, 10)]);
  assert.deepEqual(out.bins, Array(9).fill(1));
  assert.deepEqual([out.up, out.flat, out.down, out.total, out.median], [4, 1, 4, 9, 0]);
  // The tenth traded stock still contributes turnover even with no valid return.
  assert.equal(out.turnover, 10 * 123);
  assert.equal(breadth(market.item).median, .5);
  assert.equal(breadth([{...row(1, 8), turnover: null}]).turnover, null);
  assert.throws(() => breadth([]), /暂无/);
});

test('Full market pagination uses header auth and emits aggregates only', async () => {
  const calls: number[] = [];
  const result = await sentiment('private-test', async (raw, headers) => {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://fuyao.aicubes.cn');
    assert.equal(headers['X-api-key'], 'private-test');
    assert.ok(!raw.includes('private-test'));
    if (url.pathname === boardPath) return ok(b);
    if (url.pathname === calendarPath) return ok({item: [{date: '20261208'}]});
    assert.equal(url.pathname, pricePath);
    const offset = Number(url.searchParams.get('offset'));
    calls.push(offset);
    return ok({...market, item: market.item.slice(offset, offset + 2)});
  });
  assert.deepEqual(calls, [0, 2]);
  assert.equal(result.market!.total, 4);
  assert.equal(result.board!.date, result.market!.date);
  assert.doesNotMatch(JSON.stringify(result), /private-test|thscode/);
  assert.deepEqual(result.warnings, []);
});

test('No false breadth for incomplete or repeated pages, no composed data on date mismatch', async () => {
  for (const snapshot of [{...market, item: []}, {...market, item: market.item.slice(0, 2)}]) {
    const out = await sentiment('test', async url => ok(url.endsWith(boardPath) ? b : snapshot));
    assert.equal(out.board!.sealed, 6);
    assert.equal(out.market, null);
    assert.equal(out.warnings.length, 1);
  }
  const out = await sentiment('test', async url => {
    const url2 = new URL(url);
    if (url2.pathname === boardPath) return ok(b);
    if (url2.pathname === calendarPath) return ok({item: [{date: '20261207'}, {date: '20261208'}]});
    return ok({...market, timestamp: now - 86400000});
  });
  assert.match(out.warnings[0], /日期不同/);
});

test('Snapshot ready time is resolved onto the trading calendar before comparing dates', async () => {
  const saturday = Date.parse('2026-12-26T22:04:00+08:00');
  const friday = Date.parse('2026-12-25T15:00:00+08:00');
  const calendar: string[] = [];
  const result = await sentiment('test', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok({...b, timestamp: friday, trade_date: '2026-12-25'});
    if (url.pathname === calendarPath) {
      calendar.push(url.searchParams.get('start_date') + '..' + url.searchParams.get('end_date'));
      return ok({item: ['20261223', '20261224', '20261225'].map(date => ({date}))});
    }
    return ok({...market, timestamp: saturday});
  });
  assert.deepEqual(calendar, ['20261126..20261226']);
  assert.equal(result.market!.date, '2026-12-25');
  assert.equal(result.market!.timestamp, saturday);
  assert.equal(result.board!.date, result.market!.date);
  assert.deepEqual(result.warnings, []);

  // Without calendar permission the ready-time date is kept, so a weekend mismatch still warns.
  const fallback = await sentiment('test', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok({...b, timestamp: friday, trade_date: '2026-12-25'});
    if (url.pathname === calendarPath) return {code: 2003};
    return ok({...market, timestamp: saturday});
  });
  assert.equal(fallback.market!.date, '2026-12-26');
  assert.match(fallback.warnings[0], /日期不同/);
});

test('Stop on authentication or quota errors. Capability failures isolate the unavailable panel', async () => {
  for (const code of [2001, 4001]) {
    let calls = 0;
    await assert.rejects(sentiment('test', async () => { calls++; return {code, message: 'private-test'}; }),
      (e: Error) => !e.message.includes('private-test'));
    assert.equal(calls, 1);
  }
  const out = await sentiment('test', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return {code: 2003};
    if (url.pathname === calendarPath) return ok({item: [{date: '20261208'}]});
    return ok(market);
  });
  assert.equal(out.board, null); assert.equal(out.market!.up, 2);
  assert.match(out.warnings[0], /缺少行情权限/);
});

test('History uses completed sessions, checks dates and caps calls', async () => {
  let calls = 0;
  const mock: GetJson = async raw => {
    calls++;
    const url = new URL(raw);
    if (url.pathname.includes('trading-days')) {
      assert.equal(url.searchParams.get('end_date'), '20261207');
      return ok({item: ['20261120', '20261123', '20261124', '20261125', '20261126', '20261127', '20261130', '20261201', '20261202', '20261203', '20261204', '20261207', '20261208'].map(date => ({date}))});
    }
    assert.equal(url.pathname, boardPath);
    return ok({...b, trade_date: url.searchParams.get('date')});
  };
  const out = await history('test', mock, now - 3600000);
  assert.equal(calls, 11); assert.equal(out.days.length, 10);
  assert.equal(out.days.at(-1)!.date, '2026-12-07');
  await assert.rejects(history('test', async raw => raw.includes('trading-days') ? mock(raw, {}, new AbortController().signal) : ok(b), now - 3600000), /日期与请求/);
});

test('Local endpoints protect server files, verify origin, deduplicate loads and retry after failure', async t => {
  const dist = mkdtempSync(join(tmpdir(), 'radar-sentiment-dist-'));
  writeFileSync(join(dist, 'sentiment.html'), '<!doctype html><title>sentiment</title>');
  t.after(() => rmSync(dist, {recursive: true, force: true}));
  let calls = 0;
  const loaders = new Map<string, () => Promise<unknown>>([
    ['sentiment', async () => { if (++calls === 1) throw Error('private-test'); return {board: boards(b)}; }]
  ]);
  const app = createServer(loaders, {dist});
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const address = app.address();
  const origin = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
  assert.equal((await fetch(origin + '/sentiment.html')).status, 200);
  for (const f of ['market-feed.ts', 'sentiment.ts', '.env', 'server/market-feed.ts'])
    assert.equal((await fetch(origin + '/' + f)).status, 404);
  const send = (from: string) => fetch(origin + '/api/sentiment', {method: 'POST', headers: {origin: from, 'X-Market-Action': 'sync'}});
  assert.equal((await send('https://untrusted.invalid')).status, 403);
  assert.equal(calls, 0);
  const failure = await send(origin);
  assert.equal(failure.status, 502); assert.doesNotMatch(await failure.text(), /private-test/);
  const reloads = await Promise.all([send(origin), send(origin)]);
  assert.equal(calls, 2); assert.equal((await reloads[0].json()).board.sealed, 6);
});
