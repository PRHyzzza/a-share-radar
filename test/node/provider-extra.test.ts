import test from 'node:test';
import assert from 'node:assert/strict';
import {fuyaoData} from '../../server/providers.ts';
import type {GetJson} from '../../server/providers.ts';

const path = 'a-share/prices/snapshot';
const kind = '快照';
const calendarPath = 'a-share/calendar/trading-days';
const calendarKind = '交易日历';
const signal = () => new AbortController().signal;
const code = (error: Error) => (error as Error & {fuyaoCode?: number}).fuyaoCode;
const calendar = (dates: string[]) => ({
  code: 0,
  data: {item: dates.map(date => ({
    date: date.replaceAll('-', ''),
    date_ms: Date.parse(date + 'T00:00:00+08:00')
  }))}
});

test('fuyaoData retries an explicit per-second limit once and keeps fuyaoCode', async () => {
  let calls = 0;
  const data = await fuyaoData('key', path, {}, kind, signal(), async () => {
    calls++;
    return calls === 1
      ? {code: 4001, message: 'rate_limited', request_id: 'req-123'}
      : {code: 0, data: {ok: true}};
  });
  assert.deepEqual(data, {ok: true});
  assert.equal(calls, 2);

  calls = 0;
  await assert.rejects(fuyaoData('key', path, {}, kind, signal(), async () => {
    calls++;
    return {code: 4001, message: 'rate_limited', request_id: 'req-456'};
  }), (error: Error) => code(error) === 4001 && /限流/.test(error.message) &&
    /频繁/.test(error.message) && error.message.includes('req-456'));
  assert.equal(calls, 2);
});

test('fuyaoData does not retry daily, unspecified or plain HTTP limits', async () => {
  for (const body of [
    {code: 4001, message: 'daily_limited'},
    {code: 4001, message: 'unknown_limit'},
    {code: 4001, message: 'minute_limited'},
    {code: 4001}
  ]) {
    let calls = 0;
    await assert.rejects(fuyaoData('key', path, {}, kind, signal(), async () => {
      calls++;
      return body;
    }), (error: Error) => code(error) === 4001 && /限流|额度/.test(error.message));
    assert.equal(calls, 1);
  }
});

test('Default request retries only JSON-marked per-second HTTP 429', async t => {
  let calls = 0;
  let respond = async () => {
    calls++;
    return calls === 1
      ? Response.json({code: 4001, message: 'rate_limited', request_id: 'req-http'}, {status: 429})
      : Response.json({code: 0, data: {ok: 1}});
  };
  t.mock.method(globalThis, 'fetch', async () => respond());
  const data = await fuyaoData('key', path, {}, kind, signal());
  assert.deepEqual(data, {ok: 1});
  assert.equal(calls, 2);

  calls = 0;
  respond = async () => {
    calls++;
    return new Response('private', {status: 429});
  };
  await assert.rejects(fuyaoData('key', path, {}, kind, signal()),
    (error: Error) => code(error) === 4001 && /限流/.test(error.message) && !/private/.test(error.message));
  assert.equal(calls, 1);
});

test('Retry backoff stops when the AbortSignal is aborted', async () => {
  const controller = new AbortController();
  let calls = 0;
  const started = Date.now();
  const pending = fuyaoData('key', path, {}, kind, controller.signal, async () => {
    calls++;
    setTimeout(() => controller.abort(), 20);
    return {code: 4001, message: 'rate_limited'};
  });
  await assert.rejects(pending, (error: Error) => code(error) === 4001 && /限流/.test(error.message));
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 250);

  const aborted = new AbortController();
  aborted.abort();
  calls = 0;
  await assert.rejects(fuyaoData('key', path, {}, kind, aborted.signal, async () => {
    calls++;
    return {code: 4001, message: 'rate_limited'};
  }), (error: Error) => code(error) === 4001);
  assert.equal(calls, 1);
});

test('Only whitelisted request_id is exposed in provider errors', async () => {
  const key = 'secret-key-123';
  await assert.rejects(fuyaoData(key, path, {}, kind, signal(), async () =>
    ({code: 5002, message: 'upstream-private', request_id: 'req_ABC-1.2:3'})),
    (error: Error) => code(error) === 5002 && error.message.includes('req_ABC-1.2:3') &&
      !error.message.includes('upstream-private') && !error.message.includes(key));
  await assert.rejects(fuyaoData(key, path, {}, kind, signal(), async () =>
    ({code: 4001, message: 'unknown_limit', request_id: 'req-ok'})),
    (error: Error) => code(error) === 4001 && error.message.includes('req-ok') &&
      !error.message.includes('unknown_limit') && !error.message.includes(key));
  for (const request_id of [key, 'bad id', '<script>', 'a'.repeat(65), '', '中文ID']) {
    await assert.rejects(fuyaoData(key, path, {}, kind, signal(), async () =>
      ({code: 5002, message: 'private-message', request_id})),
      (error: Error) => !error.message.includes('request_id') &&
        !error.message.includes('private-message') && !error.message.includes(key));
  }
});

test('Injected get mocks are cached only when enabled, isolated by key, params and function', async () => {
  const params = {start_date: '20261201', end_date: '20261208'};
  let calls = 0;
  const get: GetJson = async () => {
    calls++;
    return calendar(['2026-12-07', '2026-12-08']);
  };
  const call = (key: string, p: Record<string, string>, fn: GetJson, cache = true) =>
    fuyaoData(key, calendarPath, p, calendarKind, signal(), fn, {cache});

  await call('k1', params, get, false);
  await call('k1', params, get, false);
  assert.equal(calls, 2);

  const first = await call('k1', params, get);
  first.item.push({date: '20261209'});
  const second = await call('k1', params, get);
  assert.equal(calls, 3);
  assert.equal(second.item.length, 2);

  await call('k2', params, get);
  assert.equal(calls, 4);
  await call('k1', {start_date: '20261202', end_date: '20261208'}, get);
  assert.equal(calls, 5);
  const other: GetJson = async () => {
    calls++;
    return calendar(['2026-12-07']);
  };
  await call('k1', params, other);
  assert.equal(calls, 6);
});

test('Calendar cache skips failures, empty lists and invalid date rows', async () => {
  const params = {start_date: '20261201', end_date: '20261208'};
  for (const body of [
    {code: 4001, message: 'unknown_limit'},
    {code: 0, data: {item: []}},
    {code: 0, data: {}},
    {code: 0, data: {item: [{date: '2026-02-30'}]}},
    {code: 0, data: {item: [{date: '20261207'}, {date: '20261207'}]}}
  ]) {
    let calls = 0;
    const get: GetJson = async () => {
      calls++;
      return body;
    };
    const call = () => fuyaoData('bad-key', calendarPath, params, calendarKind, signal(), get, {cache: true});
    if (body.code !== 0) await assert.rejects(call());
    else await call();
    if (body.code !== 0) await assert.rejects(call());
    else await call();
    assert.equal(calls, 2);
  }
  let calls = 0;
  const failing: GetJson = async () => {
    calls++;
    throw Error('network failure');
  };
  await assert.rejects(fuyaoData('bad-key', calendarPath, params, calendarKind, signal(), failing, {cache: true}));
  await assert.rejects(fuyaoData('bad-key', calendarPath, params, calendarKind, signal(), failing, {cache: true}));
  assert.equal(calls, 2);
});

test('Calendar cache expires after five minutes and follows the Shanghai close window', async t => {
  let clock = Date.parse('2026-12-08T14:59:00+08:00');
  t.mock.method(Date, 'now', () => clock);
  const params = {start_date: '20261201', end_date: '20261208'};
  let calls = 0;
  const get: GetJson = async () => {
    calls++;
    return calendar(['2026-12-07']);
  };
  const call = () => fuyaoData('clock-key', calendarPath, params, calendarKind, signal(), get, {cache: true});
  await call();
  await call();
  assert.equal(calls, 1);
  clock = Date.parse('2026-12-08T15:01:00+08:00');
  await call();
  assert.equal(calls, 2);
  clock += 5 * 60 * 1000 + 1;
  await call();
  assert.equal(calls, 3);
});

test('Calendar cache evicts the oldest entry above its size limit', async () => {
  let calls = 0;
  const get: GetJson = async () => {
    calls++;
    return calendar(['2026-12-07']);
  };
  const call = (start: number) => fuyaoData('size-key', calendarPath,
    {start_date: String(start), end_date: '20261208'}, calendarKind, signal(), get, {cache: true});
  for (let i = 0; i < 80; i++) await call(i);
  assert.equal(calls, 80);
  await call(0);
  assert.equal(calls, 81);
  await call(79);
  assert.equal(calls, 81);
});

test('Default request path caches complete calendars across calls', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    return Response.json(calendar(['2026-12-07', '2026-12-08']));
  });
  const params = {start_date: '20200101', end_date: '20200102'};
  const first = await fuyaoData('default-cache-key', calendarPath, params, calendarKind, signal());
  const second = await fuyaoData('default-cache-key', calendarPath, params, calendarKind, signal());
  assert.deepEqual(second, first);
  assert.equal(calls, 1);
});
