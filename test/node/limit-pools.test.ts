import test from 'node:test';
import assert from 'node:assert/strict';
import {loadLimitPool} from '../../server/limit-pools.ts';
import {demoPools, poolKinds} from '../../src/shared/limit-pools.ts';
import type {PoolKind} from '../../src/shared/limit-pools.ts';
import type {GetJson} from '../../server/providers.ts';

const date = '2026-12-08';
const dateMs = String(Date.parse('2026-12-08T00:00:00+08:00'));
const now = Date.parse('2026-12-08T15:05:00+08:00');
const ok = (data: unknown) => ({code: 0, data});
const upPath = '/api/a-share/special-data/limit-up-pool';
const breakPath = '/api/a-share/special-data/limit-break-pool';
const downPath = '/api/a-share/special-data/limit-down-pool';

const common = (code: string, extra: Record<string, unknown> = {}) => ({
  thscode: code, name: '样本' + code.slice(0, 6), last_price: 12.34, price_change_ratio_pct: 10.01, ...extra
});
const upRow = (code: string, extra: Record<string, unknown> = {}) => ({
  ...common(code), limit_up_time: '09:35', limit_up_reason: '业绩预增', continue_day_text: '首板',
  continue_day_cnt: 1, seal_money: 123456789, open_times: 0, ...extra
});
const breakRow = (code: string, extra: Record<string, unknown> = {}) => ({
  ...common(code, {price_change_ratio_pct: 6.2}), open_times: 2, turnover: 987654321, ...extra
});
const downRow = (code: string, extra: Record<string, unknown> = {}) => ({
  ...common(code, {price_change_ratio_pct: -10.01}), first_limit_time: '09:40', last_limit_time: '14:50', ...extra
});
const codesOf = (items: {thscode: string}[]): Set<string> => {
  const codes = new Set<string>();
  for (const row of items) codes.add(row.thscode);
  return codes;
};

test('fetches every page with official params, strips unknown fields and preserves nulls and zeros', async () => {
  const calls: {path: string; dateMs: string | null; page: string | null; size: string | null}[] = [];
  const get: GetJson = async (raw, headers) => {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://fuyao.aicubes.cn');
    assert.equal(headers['X-api-key'], 'private-test');
    assert.ok(!raw.includes('private-test'));
    calls.push({
      path: url.pathname, dateMs: url.searchParams.get('date_ms'),
      page: url.searchParams.get('page'), size: url.searchParams.get('size')
    });
    const page = Number(url.searchParams.get('page'));
    if (page === 1) {
      const items = Array.from({length: 200}, (_, i) =>
        upRow(String(i + 1).padStart(6, '0') + '.SH', {secret: 'hidden'}));
      return ok({timestamp: now, pagination: {total: 201, pages: 2, size: 200, page}, item: items});
    }
    return ok({
      timestamp: now + 1000, pagination: {total: 201, pages: 2, size: 200, page},
      item: [upRow('999999.SH', {name: '尾页股份', limit_up_reason: null, open_times: null, seal_money: 0, secret: 'hidden'})]
    });
  };
  const out = await loadLimitPool('private-test', date, 'up', get);
  assert.deepEqual(calls, [
    {path: upPath, dateMs, page: '1', size: '200'},
    {path: upPath, dateMs, page: '2', size: '200'}
  ]);
  assert.equal(out.kind, 'up');
  if (out.kind !== 'up') throw Error('应为涨停池');
  assert.equal(out.date, date);
  assert.equal(out.total, 201);
  assert.equal(out.items.length, 201);
  assert.equal(out.timestamp, now + 1000);
  assert.equal(out.earliestTimestamp,now);
  const last = out.items[200];
  assert.equal(last.thscode, '999999.SH');
  assert.equal(last.limit_up_reason, null);
  assert.equal(last.open_times, null);
  assert.equal(last.seal_money, 0);
  assert.equal('secret' in last, false);
  assert.doesNotMatch(JSON.stringify(out), /private-test|hidden/);
});

test('uses the break and down endpoints and keeps explicit zeros', async () => {
  const paths: string[] = [];
  const brk = await loadLimitPool('k', date, 'break', async raw => {
    const url = new URL(raw);
    paths.push(url.pathname);
    assert.equal(url.searchParams.get('date_ms'), dateMs);
    return ok({
      timestamp: now, pagination: {total: 1, pages: 1, size: 200, page: 1},
      item: [breakRow('000001.SZ', {open_times: 0, turnover: 0})]
    });
  });
  assert.deepEqual(paths, [breakPath]);
  assert.equal(brk.kind, 'break');
  if (brk.kind !== 'break') throw Error('应为炸板池');
  assert.equal(brk.items[0].open_times, 0);
  assert.equal(brk.items[0].turnover, 0);
  assert.equal(brk.items[0].price_change_ratio_pct, 6.2);

  const down = await loadLimitPool('k', date, 'down', async raw => {
    const url = new URL(raw);
    paths.push(url.pathname);
    return ok({timestamp: now, pagination: {total: 1, pages: 1, size: 200, page: 1}, item: [downRow('600000.SH')]});
  });
  assert.deepEqual(paths, [breakPath, downPath]);
  assert.equal(down.kind, 'down');
  if (down.kind !== 'down') throw Error('应为跌停池');
  assert.equal(down.items[0].first_limit_time, '09:40');
  assert.equal(down.items[0].last_limit_time, '14:50');
  assert.equal(down.items[0].price_change_ratio_pct, -10.01);
});

test('a null open_times does not hide the other stocks in a break pool or become zero', async () => {
  const item = Array.from({length: 15}, (_, i) =>
    breakRow(String(600001 + i) + '.SH', {open_times: i === 7 ? null : i % 3}));
  const pool = await loadLimitPool('k', date, 'break', async () => ok({
    timestamp: now, pagination: {total: item.length, pages: 1, size: 200, page: 1}, item
  }));
  assert.equal(pool.kind, 'break');
  assert.equal(pool.total, 15);
  assert.deepEqual(pool.items, item);
});

test('rejects invalid date and kind before calling upstream, and empty keys before fetching', async () => {
  let calls = 0;
  const get: GetJson = async () => { calls++; return ok({}); };
  for (const bad of ['2026-02-30', '2026-02-29', '20261208', '2026-12-8', '', '2026-13-01'])
    await assert.rejects(loadLimitPool('k', bad, 'up', get), /日期/);
  for (const bad of ['limit', 'UP', '', 'all'])
    await assert.rejects(loadLimitPool('k', date, bad as PoolKind, get), /类型/);
  assert.equal(calls, 0);
  await assert.rejects(loadLimitPool('', date, 'up', get), /FUYAO_API_KEY/);
  assert.equal(calls, 0);
});

test('handles empty pools and rejects contradictory empty pagination', async () => {
  for (const pages of [0, 1]) {
    const out = await loadLimitPool('k', date, 'down', async () => ok({
      timestamp: now, pagination: {total: 0, pages, size: 200, page: 1}, item: []
    }));
    assert.equal(out.kind, 'down');
    assert.equal(out.total, 0);
    assert.deepEqual(out.items, []);
  }
  await assert.rejects(loadLimitPool('k', date, 'down', async () => ok({
    timestamp: now, pagination: {total: 0, pages: 0, size: 200, page: 1}, item: [downRow('600000.SH')]
  })), /分页数量/);
});

test('rejects malformed or inconsistent pagination and caps the number of pages', async () => {
  const reply = (data: unknown): GetJson => async () => ok(data);
  const cases: [string, unknown, RegExp][] = [
    ['missing pagination', {timestamp: now, item: []}, /格式异常/],
    ['bad timestamp', {timestamp: 0, pagination: {total: 0, pages: 0, size: 200, page: 1}, item: []}, /格式异常/],
    ['item not array', {timestamp: now, pagination: {total: 0, pages: 0, size: 200, page: 1}, item: {}}, /格式异常/],
    ['wrong size', {timestamp: now, pagination: {total: 1, pages: 1, size: 100, page: 1}, item: [upRow('000001.SZ')]}, /格式异常/],
    ['wrong echoed page', {timestamp: now, pagination: {total: 1, pages: 1, size: 200, page: 2}, item: [upRow('000001.SZ')]}, /格式异常/],
    ['pages mismatch', {timestamp: now, pagination: {total: 201, pages: 1, size: 200, page: 1}, item: [upRow('000001.SZ')]}, /分页信息不一致/],
    ['too many pages', {timestamp: now, pagination: {total: 200 * 51, pages: 51, size: 200, page: 1}, item: []}, /上限/],
    ['missing rows for total', {timestamp: now, pagination: {total: 2, pages: 1, size: 200, page: 1}, item: [upRow('000001.SZ')]}, /分页数量/]
  ];
  for (const [name, data, pattern] of cases)
    await assert.rejects(loadLimitPool('k', date, 'up', reply(data)), pattern, name);

  const changing: GetJson = async raw => {
    const page = Number(new URL(raw).searchParams.get('page'));
    const items = page === 1
      ? Array.from({length: 200}, (_, i) => upRow(String(i + 1).padStart(6, '0') + '.SH'))
      : [upRow('999999.SH')];
    return ok({timestamp: now, pagination: {total: page === 1 ? 201 : 202, pages: 2, size: 200, page}, item: items});
  };
  await assert.rejects(loadLimitPool('k', date, 'up', changing), /翻页过程中发生变化/);

  const duplicateAcrossPages: GetJson = async raw => {
    const page = Number(new URL(raw).searchParams.get('page'));
    const items = page === 1
      ? Array.from({length: 200}, (_, i) => upRow(String(i + 1).padStart(6, '0') + '.SH'))
      : [upRow('000001.SH')];
    return ok({timestamp: now, pagination: {total: 201, pages: 2, size: 200, page}, item: items});
  };
  await assert.rejects(loadLimitPool('k', date, 'up', duplicateAcrossPages), /重复/);

  await assert.rejects(loadLimitPool('k', date, 'up', async () => ok({
    timestamp: now, pagination: {total: 2, pages: 1, size: 200, page: 1},
    item: [upRow('000001.SZ'), upRow('000001.SZ')]
  })), /重复/);
});

test('validates every pool row and never fills missing or invalid values with zero', async () => {
  const single = (row: unknown): GetJson => async () => ok({
    timestamp: now, pagination: {total: 1, pages: 1, size: 200, page: 1}, item: [row]
  });

  const upCases: [Record<string, unknown>, RegExp][] = [
    [{thscode: ''}, /代码/],
    [{name: ' '}, /名称/],
    [{last_price: null}, /最新价/],
    [{last_price: 0}, /最新价/],
    [{price_change_ratio_pct: null}, /涨跌幅/],
    [{limit_up_time: '9:35'}, /封板时间/],
    [{limit_up_time: null}, /封板时间/],
    [{limit_up_reason: undefined}, /涨停原因/],
    [{continue_day_text: ''}, /连板描述/],
    [{continue_day_cnt: null}, /连板天数/],
    [{seal_money: null}, /封单金额/],
    [{seal_money: -1}, /封单金额/],
    [{open_times: undefined}, /开板次数/],
    [{open_times: -1}, /开板次数/]
  ];
  for (const [patch, pattern] of upCases)
    await assert.rejects(loadLimitPool('k', date, 'up', single(upRow('000001.SZ', patch))), pattern);

  const breakCases: [Record<string, unknown>, RegExp][] = [
    [{open_times: -1}, /炸板次数/],
    [{open_times: undefined}, /炸板次数/],
    [{open_times: 1.5}, /炸板次数/],
    [{turnover: null}, /成交额/],
    [{turnover: -5}, /成交额/]
  ];
  for (const [patch, pattern] of breakCases)
    await assert.rejects(loadLimitPool('k', date, 'break', single(breakRow('000001.SZ', patch))), pattern);

  const downCases: [Record<string, unknown>, RegExp][] = [
    [{first_limit_time: null}, /跌停时间/],
    [{first_limit_time: '24:00'}, /跌停时间/],
    [{last_limit_time: undefined}, /跌停时间/]
  ];
  for (const [patch, pattern] of downCases)
    await assert.rejects(loadLimitPool('k', date, 'down', single(downRow('000001.SZ', patch))), pattern);
});

test('propagates upstream Chinese errors without leaking keys or upstream message text', async () => {
  await assert.rejects(loadLimitPool('private-key', date, 'up', async () => ({code: 2003, message: 'private-key-upstream'})),
    (error: Error) => error.message.includes('缺少行情权限') && !error.message.includes('private-key'));
  await assert.rejects(loadLimitPool('private-key', date, 'up', async () => ({code: 4001, message: 'private-key-upstream'})),
    (error: Error) => error.message.length > 0 && !error.message.includes('private-key'));
  await assert.rejects(loadLimitPool('private-key', date, 'up', async () => ({code: 0})), /格式异常/);
});

test('demo pools are local, labelled by kind and consistent', () => {
  const pools = demoPools('2026-12-08');
  assert.deepEqual(poolKinds, ['up', 'break', 'down']);
  for (const kind of poolKinds) {
    const payload = pools[kind];
    assert.equal(payload.kind, kind);
    assert.equal(payload.date, '2026-12-08');
    assert.ok(payload.timestamp > 0);
    assert.ok(payload.items.length > 0);
    assert.equal(payload.total, payload.items.length);
    assert.equal(codesOf(payload.items).size, payload.items.length);
  }
  const up = pools.up, brk = pools.break, down = pools.down;
  if (up.kind !== 'up') throw Error('示例类型不一致');
  if (brk.kind !== 'break') throw Error('示例类型不一致');
  if (down.kind !== 'down') throw Error('示例类型不一致');
  assert.ok(up.items.some(row => row.limit_up_reason === null));
  assert.ok(up.items.some(row => row.open_times === null));
  assert.ok(brk.items.every(row => row.turnover > 0));
  assert.ok(down.items.every(row => row.price_change_ratio_pct < 0));
});
