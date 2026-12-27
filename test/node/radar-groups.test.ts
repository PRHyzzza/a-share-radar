import test from 'node:test';
import assert from 'node:assert/strict';
import {loadGroups} from '../../server/radar-groups.ts';
import type {GetJson} from '../../server/providers.ts';
import type {LimitBreakStock, LimitUpStock} from '../../src/shared/limit-pools.ts';
import type {RadarPayload} from '../../src/shared/radar.ts';

const date = '2026-12-08';
const ok = (data: unknown) => ({code: 0, data});
const path = '/api/a-share-index/constituents/ths-index-list-by-stock';

const upRow = (thscode: string, extra: Partial<LimitUpStock> = {}): LimitUpStock => ({
  thscode, name: '涨停' + thscode.slice(0, 6), last_price: 10, price_change_ratio_pct: 10,
  limit_up_time: '09:35', limit_up_reason: null, continue_day_text: '首板',
  continue_day_cnt: 1, seal_money: 1000, open_times: 0, ...extra
});

const breakRow = (thscode: string, extra: Partial<LimitBreakStock> = {}): LimitBreakStock => ({
  thscode, name: '炸板' + thscode.slice(0, 6), last_price: 10, price_change_ratio_pct: 5,
  open_times: 1, turnover: 1000, ...extra
});

const sector = (thscode: string, name: string, type: string) => ({thscode, name, type});
const group = (thscode: string, index_list: unknown) => ({thscode, index_list});
const pad = (value: number) => String(value).padStart(6, '0');
const rowOf = (payload: RadarPayload, code: string) => payload.rows.find(row => row.code === code)!;

test('merges current and prior codes, ignores other types and computes sector metrics and delta', async () => {
  const A = '000001.SZ', B = '600002.SH', D = '000004.SZ', E = '300005.SZ', F = '600006.SH';
  const P = '600007.SH', Q = '600008.SH', R = '600009.SH', S = '600010.SH';
  const up = [upRow(A, {continue_day_cnt: 3}), upRow(B)];
  const broken = [breakRow(D), breakRow(E), breakRow(F)];
  const prior = {date: '2026-12-07', up: [upRow(A), upRow(P), upRow(Q), upRow(R), upRow(S)]};
  const mapping: Record<string, unknown[]> = {
    [A]: [sector('881101.TI', '种植业与林业', 'industry'), sector('881201.TI', '概念甲', 'cn_concept'),
      sector('881203.TI', '概念丙', 'cn_concept'), {thscode: '无效', name: null, type: 'region'}, {type: 'other'}],
    [B]: [sector('881101.TI', '种植业与林业', 'industry'), sector('881101.TI', '种植业与林业', 'industry'),
      sector('881202.TI', '概念乙', 'cn_concept')],
    [D]: [sector('881101.TI', '种植业与林业', 'industry'), sector('881201.TI', '概念甲', 'cn_concept')],
    [E]: [],
    [F]: [sector('881102.TI', '煤炭开采', 'industry')],
    [P]: [sector('881101.TI', '种植业与林业', 'industry')],
    [Q]: [sector('881202.TI', '概念乙', 'cn_concept'), sector('881103.TI', '昨日行业', 'industry')],
    [R]: [sector('881202.TI', '概念乙', 'cn_concept')],
    [S]: []
  };

  const calls: {raw: string; url: URL; headers: Record<string, string>; signal: AbortSignal}[] = [];
  const get: GetJson = async (raw, headers, signal) => {
    const url = new URL(raw);
    calls.push({raw, url, headers, signal});
    const codes = (url.searchParams.get('thscode') ?? '').split(',').filter(Boolean);
    return ok({item: codes.map(code => group(code, mapping[code] ?? []))});
  };
  const out = await loadGroups('private-test', date, up, broken, prior, get);

  assert.equal(calls.length, 1);
  const {raw, url, headers, signal} = calls[0];
  assert.equal(url.origin, 'https://fuyao.aicubes.cn');
  assert.equal(url.pathname, path);
  assert.deepEqual([...url.searchParams.keys()], ['thscode']);
  assert.equal(url.searchParams.has('type'), false);
  assert.deepEqual(url.searchParams.get('thscode')!.split(','), [A, B, D, E, F, P, Q, R, S]);
  assert.equal(headers['X-api-key'], 'private-test');
  assert.ok(!raw.includes('private-test'));
  assert.equal(signal.aborted, false);

  assert.equal(out.date, date);
  assert.equal(out.previous, '2026-12-07');
  assert.deepEqual(out.up, up);
  assert.deepEqual(out.broken, broken);
  assert.deepEqual(out.warnings, []);
  assert.deepEqual(out.unmatched, {industry: 1, cn_concept: 2});
  assert.deepEqual(out.rows.map(row => row.code), ['ti881101', 'ti881201', 'ti881203', 'ti881202', 'ti881102']);
  assert.deepEqual(rowOf(out, 'ti881101'), {
    code: 'ti881101', name: '种植业与林业', kind: 'industry',
    up: [A, B], broken: [D], peak: 3, sealRate: 2 / 3, delta: 0
  });
  // A was sealed on both days, so neither of its concepts gained a sealed stock.
  assert.deepEqual(rowOf(out, 'ti881201'), {
    code: 'ti881201', name: '概念甲', kind: 'cn_concept',
    up: [A], broken: [D], peak: 3, sealRate: 1 / 2, delta: 0
  });
  assert.deepEqual(rowOf(out, 'ti881203'), {
    code: 'ti881203', name: '概念丙', kind: 'cn_concept',
    up: [A], broken: [], peak: 3, sealRate: 1, delta: 0
  });
  assert.deepEqual(rowOf(out, 'ti881202'), {
    code: 'ti881202', name: '概念乙', kind: 'cn_concept',
    up: [B], broken: [], peak: 1, sealRate: 1, delta: -1
  });
  assert.deepEqual(rowOf(out, 'ti881102'), {
    code: 'ti881102', name: '煤炭开采', kind: 'industry',
    up: [], broken: [F], peak: null, sealRate: 0, delta: 0
  });
  assert.equal(rowOf(out, 'ti881103'), undefined);
  assert.doesNotMatch(JSON.stringify(out), /private-test|昨日行业|region/);
});

test('splits merged unique codes into batches of at most 100 with only thscode query', async () => {
  const up = Array.from({length: 60}, (_, i) => upRow(pad(100000 + i) + '.SH'));
  const broken = Array.from({length: 50}, (_, i) => breakRow(pad(200000 + i) + '.SZ'));
  const extraPrior = Array.from({length: 15}, (_, i) => upRow(pad(300000 + i) + '.SH'));
  const prior = {date: '2026-12-07', up: [...up.slice(0, 10), ...extraPrior]};
  const expected = [...up, ...broken, ...extraPrior].map(stock => stock.thscode);
  const batches: string[][] = [];

  const get: GetJson = async (raw, headers) => {
    const url = new URL(raw);
    assert.equal(url.origin, 'https://fuyao.aicubes.cn');
    assert.equal(url.pathname, path);
    assert.deepEqual([...url.searchParams.keys()], ['thscode']);
    assert.equal(url.searchParams.has('type'), false);
    assert.equal(headers['X-api-key'], 'private-key');
    assert.ok(!raw.includes('private-key'));
    const codes = url.searchParams.get('thscode')!.split(',');
    batches.push(codes);
    return ok({item: codes.map(code => group(code, [sector('881101.TI', '银行', 'industry')]))});
  };

  const out = await loadGroups('private-key', date, up, broken, prior, get);
  assert.deepEqual(batches.map(batch => batch.length), [100, 25]);
  assert.deepEqual(batches.flat(), expected);
  assert.equal(new Set(batches.flat()).size, 125);

  assert.equal(out.previous, '2026-12-07');
  assert.equal(out.rows.length, 1);
  const row = out.rows[0];
  assert.equal(row.code, 'ti881101');
  assert.equal(row.kind, 'industry');
  assert.deepEqual(row.up, up.map(stock => stock.thscode));
  assert.deepEqual(row.broken, broken.map(stock => stock.thscode));
  assert.equal(row.peak, 1);
  assert.equal(row.sealRate, 60 / 110);
  assert.equal(row.delta, 35);
  assert.deepEqual(out.unmatched, {industry: 0, cn_concept: 110});
});

test('empty pools make no requests and previous-only sectors are not output', async () => {
  let calls = 0;
  const get: GetJson = async () => {
    calls++;
    return ok({});
  };
  const empty = await loadGroups('k', date, [], [], null, get);
  assert.equal(calls, 0);
  assert.deepEqual(empty, {
    date, previous: null, up: [], broken: [], rows: [],
    unmatched: {industry: 0, cn_concept: 0}, warnings: []
  });

  const emptyPrior = await loadGroups('k', date, [], [], {date: '2026-12-07', up: []}, get);
  assert.equal(calls, 0);
  assert.deepEqual(emptyPrior, {
    date, previous: '2026-12-07', up: [], broken: [], rows: [],
    unmatched: {industry: 0, cn_concept: 0}, warnings: []
  });

  const priorStock = upRow('600001.SH');
  let requested: string[] = [];
  const prior = {date: '2026-12-07', up: [priorStock]};
  const out = await loadGroups('k', date, [], [], prior, async raw => {
    const url = new URL(raw);
    assert.equal(url.pathname, path);
    requested = url.searchParams.get('thscode')!.split(',');
    return ok({item: [group('600001.SH', [sector('881101.TI', '种植业', 'industry')])]});
  });
  assert.deepEqual(requested, ['600001.SH']);
  assert.equal(out.previous, '2026-12-07');
  assert.deepEqual(out.up, []);
  assert.deepEqual(out.broken, []);
  assert.deepEqual(out.rows, []);
  assert.deepEqual(out.unmatched, {industry: 0, cn_concept: 0});
});

test('rejects duplicate codes, cross-pool conflicts and invalid dates before fetching', async () => {
  let calls = 0;
  const get: GetJson = async () => {
    calls++;
    return ok({item: []});
  };
  await assert.rejects(loadGroups('k', date, [upRow('000001.SZ'), upRow('000001.SZ')], [], null, get), /重复/);
  await assert.rejects(loadGroups('k', date, [], [breakRow('000001.SZ'), breakRow('000001.SZ')], null, get), /重复/);
  await assert.rejects(loadGroups('k', date, [upRow('000001.SZ')], [breakRow('000001.SZ')], null, get), /冲突/);
  await assert.rejects(loadGroups('k', date, [], [], {
    date: '2026-12-07', up: [upRow('600007.SH'), upRow('600007.SH')]
  }, get), /重复/);
  await assert.rejects(loadGroups('k', '2026-02-30', [], [], null, get), /日期/);
  assert.equal(calls, 0);
});

test('rejects malformed mapping responses instead of treating them as empty', async () => {
  const A = '000001.SZ';
  const stock = upRow(A);
  const cases: [string, unknown, RegExp][] = [
    ['null data', null, /格式异常/],
    ['array data', [], /格式异常/],
    ['missing item', {}, /格式异常/],
    ['item not array', {item: {}}, /格式异常/],
    ['null row', {item: [null]}, /格式异常/],
    ['string row', {item: ['x']}, /格式异常/],
    ['missing thscode', {item: [{index_list: []}]}, /格式异常/],
    ['non-string thscode', {item: [{thscode: 1, index_list: []}]}, /格式异常/],
    ['invalid thscode format', {item: [{thscode: 'bad', index_list: []}]}, /格式异常/],
    ['unrequested stock', {item: [group('600999.SH', [])]}, /未请求/],
    ['duplicate stock', {item: [group(A, []), group(A, [])]}, /重复/],
    ['missing stock', {item: []}, /缺少/],
    ['missing index_list', {item: [{thscode: A}]}, /格式异常/],
    ['null index_list', {item: [group(A, null)]}, /格式异常/],
    ['object index_list', {item: [{thscode: A, index_list: {}}]}, /格式异常/],
    ['null index entry', {item: [group(A, [null])]}, /格式异常/],
    ['string index entry', {item: [group(A, ['x'])]}, /格式异常/],
    ['array index entry', {item: [group(A, [[]])]}, /格式异常/],
    ['missing type', {item: [group(A, [{thscode: '881101.TI', name: '行业'}])]}, /格式异常/],
    ['non-string type', {item: [group(A, [{thscode: '881101.TI', name: '行业', type: 1}])]}, /格式异常/],
    ['bad index code suffix', {item: [group(A, [sector('881101.SH', '行业', 'industry')])]}, /格式异常/],
    ['short index code', {item: [group(A, [sector('88110.TI', '行业', 'industry')])]}, /格式异常/],
    ['null index code', {item: [group(A, [{thscode: null, name: '行业', type: 'cn_concept'}])]}, /格式异常/],
    ['missing name', {item: [group(A, [{thscode: '881101.TI', type: 'industry'}])]}, /格式异常/],
    ['blank name', {item: [group(A, [sector('881101.TI', '  ', 'cn_concept')])]}, /格式异常/],
    ['conflicting duplicate sector', {item: [group(A, [
      sector('881101.TI', '甲', 'industry'), sector('881101.TI', '乙', 'industry')
    ])]}, /冲突/]
  ];
  for (const [name, data, pattern] of cases)
    await assert.rejects(loadGroups('k', date, [stock], [], null, async () => ok(data)), pattern, name);
});

test('ignores non-target sector types and dedupes repeated membership per stock', async () => {
  const A = '000001.SZ', B = '600002.SH';
  const up = [upRow(A)];
  const broken = [breakRow(B)];
  const get: GetJson = async raw => {
    const codes = new URL(raw).searchParams.get('thscode')!.split(',');
    const rows = codes.map(code => code === A ? group(A, [
      {type: 'region', thscode: 'bad', name: null},
      sector('881101.TI', '行业一', 'industry'),
      sector('881101.TI', '行业一', 'industry'),
      {type: 'concept', thscode: '881999.TI', name: '旧概念'},
      sector('881201.TI', '概念一', 'cn_concept'),
      {thscode: '881101.TI', name: '重复无效', type: 'other'}
    ]) : group(B, [{type: 'region', thscode: '881101.TI', name: '区域'}]));
    return ok({item: rows});
  };
  const out = await loadGroups('k', date, up, broken, null, get);
  assert.deepEqual(out.rows.map(row => row.code), ['ti881101', 'ti881201']);
  assert.deepEqual(rowOf(out, 'ti881101'), {
    code: 'ti881101', name: '行业一', kind: 'industry',
    up: [A], broken: [], peak: 1, sealRate: 1, delta: null
  });
  assert.deepEqual(rowOf(out, 'ti881201'), {
    code: 'ti881201', name: '概念一', kind: 'cn_concept',
    up: [A], broken: [], peak: 1, sealRate: 1, delta: null
  });
  assert.deepEqual(out.unmatched, {industry: 1, cn_concept: 1});
});

test('peak takes the largest valid integer and seal rate counts only current members', async () => {
  const A = '000001.SZ', B = '600002.SH', C = '000003.SZ', D = '600004.SH';
  const E = '000005.SZ', F = '600006.SH', G = '000007.SZ', X = '300008.SZ', Y = '600009.SH';
  const up = [
    upRow(A, {continue_day_cnt: 2}), upRow(B, {continue_day_cnt: 5}),
    upRow(C, {continue_day_cnt: 9.5}), upRow(D, {continue_day_cnt: '8' as unknown as number}),
    upRow(E, {continue_day_cnt: null as unknown as number}),
    upRow(F, {continue_day_cnt: Number.NaN}), upRow(G, {continue_day_cnt: 0})
  ];
  const broken = [breakRow(X), breakRow(Y)];
  const mapping: Record<string, unknown[]> = {
    [A]: [sector('881101.TI', '行业甲', 'industry')],
    [B]: [sector('881101.TI', '行业甲', 'industry')],
    [C]: [sector('881101.TI', '行业甲', 'industry')],
    [D]: [sector('881101.TI', '行业甲', 'industry')],
    [E]: [sector('881101.TI', '行业甲', 'industry')],
    [F]: [sector('881102.TI', '行业乙', 'industry')],
    [G]: [sector('881103.TI', '行业丙', 'industry')],
    [X]: [sector('881101.TI', '行业甲', 'industry')],
    [Y]: [sector('881101.TI', '行业甲', 'industry')]
  };
  const cache: Record<string, unknown[]> = mapping;
  const out = await loadGroups('k', date, up, broken, null, async raw => {
    const codes = new URL(raw).searchParams.get('thscode')!.split(',');
    return ok({item: codes.map(code => group(code, cache[code] ?? []))});
  });
  assert.equal(out.previous, null);
  assert.ok(out.rows.every(row => row.delta === null));
  assert.deepEqual(out.rows.map(row => row.code), ['ti881101', 'ti881102', 'ti881103']);
  assert.deepEqual(rowOf(out, 'ti881101'), {
    code: 'ti881101', name: '行业甲', kind: 'industry',
    up: [A, B, C, D, E], broken: [X, Y], peak: 5, sealRate: 5 / 7, delta: null
  });
  assert.deepEqual(rowOf(out, 'ti881102'), {
    code: 'ti881102', name: '行业乙', kind: 'industry',
    up: [F], broken: [], peak: null, sealRate: 1, delta: null
  });
  assert.deepEqual(rowOf(out, 'ti881103'), {
    code: 'ti881103', name: '行业丙', kind: 'industry',
    up: [G], broken: [], peak: null, sealRate: 1, delta: null
  });
  assert.deepEqual(out.unmatched, {industry: 0, cn_concept: 9});
});

test('delta is null without prior data and counts zero yesterday stocks when prior exists', async () => {
  const A = '000001.SZ';
  const stock = upRow(A);
  const requested: string[][] = [];
  const get: GetJson = async raw => {
    requested.push(new URL(raw).searchParams.get('thscode')!.split(','));
    return ok({item: [group(A, [sector('881101.TI', '行业甲', 'industry')])]});
  };
  const without = await loadGroups('k', date, [stock], [], null, get);
  assert.equal(without.previous, null);
  assert.equal(rowOf(without, 'ti881101').delta, null);

  const withPrior = await loadGroups('k', date, [stock], [], {date: '2026-12-07', up: []}, get);
  assert.equal(withPrior.previous, '2026-12-07');
  assert.equal(rowOf(withPrior, 'ti881101').delta, 1);
  assert.ok(requested.every(codes => codes.length === 1 && codes[0] === A));
});

test('handles empty index_list, missing key and sanitized upstream errors', async () => {
  const A = '000001.SZ';
  const stock = upRow(A);
  let calls = 0;
  const counting: GetJson = async () => {
    calls++;
    return ok({});
  };
  await assert.rejects(loadGroups('', date, [stock], [], null, counting), /FUYAO_API_KEY/);
  assert.equal(calls, 0);

  const keyed = (body: unknown): GetJson => async () => body;
  await assert.rejects(loadGroups('private-key', date, [stock], [], null, keyed({code: 2003, message: 'private-key-upstream'})),
    (error: Error) => error.message.includes('缺少行情权限') && !error.message.includes('private-key'));
  await assert.rejects(loadGroups('private-key', date, [stock], [], null, keyed({code: 4001, message: 'private-key-upstream'})),
    (error: Error) => error.message.length > 0 && !error.message.includes('private-key'));
  await assert.rejects(loadGroups('private-key', date, [stock], [], null, keyed({code: 5001, message: 'private-key-upstream'})),
    (error: Error) => error.message.includes('个股板块') && !error.message.includes('private-key'));
  await assert.rejects(loadGroups('private-key', date, [stock], [], null, keyed({code: 0})), /格式异常/);
  await assert.rejects(loadGroups('private-key', date, [stock], [], null, keyed(null)), /格式异常/);

  const emptyList = await loadGroups('k', date, [stock], [], null, async () =>
    ok({item: [group(A, [])]}));
  assert.deepEqual(emptyList.rows, []);
  assert.deepEqual(emptyList.unmatched, {industry: 1, cn_concept: 1});
});
