import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import * as R from '../../src/shared/rotation.ts';
import {createDemo} from '../../src/shared/demo.ts';
import {fuyao, tencent, windowAt} from '../../server/providers.ts';
import type {GetJson} from '../../server/providers.ts';
import {createServer} from '../../server/index.ts';

const data = createDemo(), t = data.dates.length - 1;
const almost = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-8, x + ' vs ' + y);

test('Reference image: totals, comparison, and six longest transitions', () => {
  const s = R.snapshot(data, R.baseCode, t, 5);
  assert.equal(s.date, '2026-12-08');
  assert.equal(s.earlier, '2026-12-01');
  assert.deepEqual(s.current, [6, 4, 3, 8]);
  assert.deepEqual(s.past, [1, 8, 9, 3]);
  assert.deepEqual(s.movers.slice(0, 6).map(r => r.name), ['白酒', '食品饮料', '地产', '旅游', '传媒', '军工']);
  assert.equal(s.movers.length, 10);
  almost(s.movers[0].x, 14.8); almost(s.movers[0].y, 5.7);
  almost(s.movers[0].prev.x, 6.25); almost(s.movers[0].prev.y, -8);
});

test('Coordinate definitions and treatment of zero', () => {
  const asset = Array(21).fill(100), benchmark = Array(21).fill(100);
  assert.equal(R.point(asset, benchmark, 20).q, 0);
  benchmark[20] = 110; asset[20] = 121; asset[15] = 120;
  const p = R.point(asset, benchmark, 20);
  almost(p.x, 10); almost(p.y, (121 / 120 - 1.1) * 100); assert.equal(p.q, 1);
  assert.equal(R.quadrant(-1, 0), 3); assert.equal(R.quadrant(-1, -1), 2);
});

test('Historical snapshots use no later prices', () => {
  for (const base of Object.keys(R.indices)) for (const span of [5, 10, 20]) {
    const partial = {prices: {} as Record<string, number[]>, dates: data.dates.slice(0, 41)};
    for (const [c, p] of Object.entries(data.prices)) partial.prices[c] = p.slice(0, 41);
    assert.deepEqual(R.snapshot(data, base, 40, span), R.snapshot(partial, base, 40, span));
  }
  assert.throws(() => R.snapshot(data, R.baseCode, 39, 20));
});

test('Four index tiles, MA60 and missing history', () => {
  const expected = [[3639.59, 1.08, -2.2], [10768.18, 1.59, -8.7], [2335.84, 1.51, -14.6], [1366.16, 2.84, -1.1]];
  Object.keys(R.indices).slice(1).forEach((c, i) => {
    const k = R.indexStats(data.prices[c], t)!;
    almost(k.close, expected[i][0]); almost(k.change!, expected[i][1]); almost(k.bias!, expected[i][2]);
    assert.equal(k.average.length, 40);
    assert.equal(R.indexStats(data.prices[c], 58)!.bias, null);
  });
  assert.equal(R.indexStats(undefined, t), null);
});

test('CSV parsing, common dates, unsupported or ambiguous rows', () => {
  const days = data.dates.slice(0, 42);
  const csv = [String.fromCharCode(0xfeff) + '日期,代码,收盘价', ...days.flatMap((d, i) => [
    d + ',000300.SH,3000', ...(i ? [d + ',sh512690,1.02'] : [])
  ]).reverse()].join('\r\n');
  const clean = R.fromCSV(csv);
  assert.equal(clean.dates.length, 41);
  assert.equal(clean.dates[0], days[1]);
  assert.equal(R.snapshot(clean, R.baseCode, 40, 20).rows.length, 1);
  for (const bad of [days[1] + ',512690,2', '2025-02-30,512690,1', days[0] + ',512690,-2', days[0] + ',unknown,1'])
    assert.throws(() => R.fromCSV(csv + '\n' + bad));
  assert.throws(() => R.fromCSV('date,code,close\n2026-08-11,512690,1'), /沪深300/);
  assert.throws(() => R.fromCSV('date,code,close\n2026-08-11,512690,1\n2026-08-11,000300,2'), /41/);
});

const now = Date.parse('2026-12-08T16:00:00+08:00');

test('Before Shanghai close skip the current day', () => {
  const early = windowAt(now - 3600001), late = windowAt(now);
  assert.equal(early.end, Date.parse('2026-12-07T23:59:59.999+08:00'));
  assert.equal(late.end, now);
});

test('Fuyao index and ETF batch API, trading dates use Shanghai local time', async () => {
  const calls: number[] = [];
  const mock: GetJson = async (raw, headers) => {
    const u = new URL(raw), ids = u.searchParams.get('thscodes')!.split(',');
    assert.equal(headers['X-api-key'], 'test-only');
    assert.equal(u.origin, 'https://fuyao.aicubes.cn');
    assert.equal(u.searchParams.get('interval'), '1d');
    assert.equal(u.searchParams.get('start'), String(windowAt(now).start));
    assert.equal(u.searchParams.get('end'), String(now));
    assert.ok(!raw.includes('test-only'));
    if (!calls.length) assert.deepEqual(ids, ['000300.SH', '000001.SH', '399001.SZ', '399006.SZ', '000688.SH']);
    assert.equal(u.pathname, calls.length ? '/api/fund/market/historical-batch' : '/api/a-share-index/prices/historical-batch');
    calls.push(ids.length);
    return {
      code: 0, data: {
        interval: '1d', adjust: null, item: ids.map(thscode => ({
          thscode, item: data.dates.map((d, i) => ({
            date_ms: Date.parse(d + 'T00:00:00+08:00'), close_price: 100 + i
          }))
        }))
      }
    };
  };
  const out = await fuyao('test-only', mock, now);
  assert.deepEqual(calls, [5, 10, 10, 1]);
  assert.deepEqual(out.dates, data.dates);
  assert.equal(Object.keys(out.prices).length, 26);
  assert.equal(out.prices.sh000300.at(-1), 100 + t);
  assert.equal(R.snapshot(out, R.baseCode, t, 5).rows.length, 21);
});

test('Fuyao rejects incomplete or invalid responses and distinguishes account errors', async () => {
  for (const [body, expected] of [
    [{code: 2001}, /密钥无效/], [{code: 2003}, /指数.*缺少行情权限/],
    [{code: 4001, message: 'daily_limited'}, /今日.*额度/], [{code: 4001, message: 'rate_limited'}, /限流/],
    [{code: 5002}, /上游服务超时/], [null, /响应格式/], [{code: 0, data: {item: {}}}, /日线格式/],
    [{code: 0, data: {item: [{thscode: '000300.SH', item: []}]}}, /沪深300.*缺少日线/]
  ] as [unknown, RegExp][]) await assert.rejects(fuyao('test-only', async () => body, now), expected);
});

test('Network failures and HTTP limits produce safe, distinct messages', async t => {
  let result: unknown;
  t.mock.method(globalThis, 'fetch', async (url: unknown, options: RequestInit) => {
    assert.equal(options.redirect, 'error');
    if (result instanceof Error) throw result;
    return result as Response;
  });
  for (const [input, expected] of [
    [new TypeError('private', {cause: {code: 'ENOTFOUND'}}), /DNS/],
    [new TypeError('private', {cause: {code: 'ECONNREFUSED'}}), /拒绝连接/],
    [new TypeError('private', {cause: {code: 'ETIMEDOUT'}}), /请求超时/],
    [new DOMException('private', 'TimeoutError'), /请求超时/],
    [new Response('private', {status: 429}), /限流/],
    [Response.json({code: 4001, message: 'daily_limited'}, {status: 429}), /今日.*额度/],
    [new Response('private', {status: 502}), /HTTP 502/],
    [new Response('<html>private</html>'), /JSON/]
  ] as [unknown, RegExp][]) {
    result = input;
    await assert.rejects(fuyao('test-only'), (e: Error) => expected.test(e.message) && !/private|test-only/.test(e.message));
  }
});

test('Providers reject missing authorization and partial batches without publishing credentials', async () => {
  await assert.rejects(fuyao('', () => assert.fail()), /未配置/);
  await assert.rejects(fuyao('test-only', async () => ({code: 2003, message: 'sensitive'})),
    (e: Error) => e.message.includes('缺少行情权限') && !e.message.includes('sensitive'));
  await assert.rejects(fuyao('test-only', async () => ({code: 0, data: {item: []}})), /缺少日线/);
  await assert.rejects(tencent(async () => ({data: {}})), /暂无日线/);
});

test('Tencent handles both day and qfqday with string closes', async () => {
  const output = await tencent(async url => {
    const key = new URL(url).searchParams.get('param')!.split(',')[0];
    const type = R.indices[key] ? 'day' : 'qfqday';
    return {data: {[key]: {[type]: data.dates.map((d, i) => [d, '1', String(data.prices[key][i])])}}};
  }, now);
  assert.deepEqual(output, data);
});

test('Local HTTP service serves built assets and blocks private files and cross-origin sync', async t => {
  const dist = mkdtempSync(join(tmpdir(), 'radar-dist-'));
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>radar</title>');
  writeFileSync(join(dist, 'sentiment.html'), '<!doctype html><title>sentiment</title>');
  writeFileSync(join(dist, 'assets', 'app.js'), 'console.log(1)');
  t.after(() => rmSync(dist, {recursive: true, force: true}));
  const app = createServer(undefined, {dist});
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const address = app.address();
  const url = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
  for (const f of ['/', '/index.html', '/sentiment.html', '/assets/app.js'])
    assert.equal((await fetch(url + f)).status, 200);
  for (const path of ['/.env', '/.env?raw=1', '/.env.example', '/config.ts', '/providers.ts', '/server/index.ts',
    '/src/shared/rotation.ts', '/package.json', '/api/fuyao', '/assets/..%2f..%2fpackage.json'])
    assert.equal((await fetch(url + path)).status, 404);
  const foreign = await fetch(url + '/api/fuyao', {method: 'POST', headers: {Origin: 'https://example.invalid', 'X-Market-Action': 'sync'}});
  assert.equal(foreign.status, 403);
});
