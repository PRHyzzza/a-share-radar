import test from 'node:test';
import assert from 'node:assert/strict';
import {loadLadder, parseLadder} from '../../server/ladder.ts';
import {
  demoLadder, ladderPromotions, ladderTierOf, parseLadderPayload, standardLadderDate
} from '../../src/shared/ladder.ts';
import type {LadderPayload} from '../../src/shared/ladder.ts';
import type {GetJson} from '../../server/providers.ts';

const now = Date.parse('2025-06-21T09:00:00+08:00');
const ok = (data: unknown) => ({code: 0, data});
const compact = (date: string) => date.replaceAll('-', '');
const ladderPath = '/api/a-share/special-data/limit-up-ladder';

const emptyBoards = (): Record<string, unknown[]> => ({
  two_board: [], three_board: [], four_board: [], five_board: [], six_board: [], seven_over: []
});

const day = (date: string, boards: Record<string, unknown[]> = {}) => ({
  date: compact(date),
  boards: {...emptyBoards(), ...boards}
});

const row = (thscode: string, boardNum: number, sealNextday: boolean | null = null,
  extra: Record<string, unknown> = {}) => ({
  thscode, ticker: thscode.slice(0, 6), name: '示例' + thscode.slice(0, 3),
  board_num: boardNum, seal_nextday: sealNextday, sign_level: 1, ...extra
});

const response = (item: unknown, overrides: Record<string, unknown> = {}) => ({
  timestamp: now,
  window: {
    length: 30,
    date_list: ['20250620', '20250619', '20250618'].slice(0, Array.isArray(item) ? item.length : 0),
    board_caps: {two_board: 1, three_board: 1, four_board: 1, five_board: 1, six_board: 1, seven_over: 1}
  },
  item,
  ...overrides
});

test('loads the single ladder endpoint without params and maps all tiers to the shared contract', async () => {
  const calls: {url: string; headers: Record<string, string>; signal: AbortSignal}[] = [];
  const get: GetJson = async (raw, headers, signal) => {
    calls.push({url: raw, headers, signal});
    return ok(response([
      day('2025-06-19', {
        two_board: [row('000001.SZ', 2, false, {secret: 'hidden'})],
        three_board: [row('600003.SH', 3, true)]
      }),
      day('2025-06-20', {
        two_board: [row('603986.SH', 2, null), row('000002.SZ', 2, true)],
        four_board: [row('600004.SH', 4, false)],
        five_board: [row('600005.SH', 5, true)],
        six_board: [row('600006.SH', 6, false)],
        seven_over: [row('300007.SZ', 9, true, {sign_level: 3, ticker: 'ignored'})]
      })
    ]));
  };

  const out = await loadLadder('private-test', get);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, 'https://fuyao.aicubes.cn');
  assert.equal(url.pathname, ladderPath);
  assert.equal(url.search, '');
  assert.equal(calls[0].headers['X-api-key'], 'private-test');
  assert.ok(!calls[0].url.includes('private-test'));
  assert.equal(calls[0].signal.aborted, false);

  assert.equal(out.timestamp, now);
  assert.deepEqual(out.days.map(d => d.date), ['2025-06-20', '2025-06-19']);
  assert.deepEqual(out.days[0], {
    date: '2025-06-20',
    stocks: [
      {code: '603986.SH', name: '示例603', level: 2, next: null},
      {code: '000002.SZ', name: '示例000', level: 2, next: null},
      {code: '600004.SH', name: '示例600', level: 4, next: null},
      {code: '600005.SH', name: '示例600', level: 5, next: null},
      {code: '600006.SH', name: '示例600', level: 6, next: null},
      {code: '300007.SZ', name: '示例300', level: 9, next: null}
    ]
  });
  assert.deepEqual(out.days[1], {
    date: '2025-06-19',
    stocks: [
      {code: '000001.SZ', name: '示例000', level: 2, next: false},
      {code: '600003.SH', name: '示例600', level: 3, next: true}
    ]
  });
  assert.deepEqual(Object.keys(out.days[0].stocks[0]).sort(), ['code', 'level', 'name', 'next']);
  assert.doesNotMatch(JSON.stringify(out), /private-test|hidden|ticker|sign_level/);
});

test('keeps every row even when board_caps suggests a smaller display count', async () => {
  const twoBoard = Array.from({length: 8}, (_, i) => row(String(600101 + i) + '.SH', 2, i % 2 === 0));
  const sevenOver = [
    row('300101.SZ', 7, true), row('300102.SZ', 8, false), row('300103.SZ', 12, null)
  ];
  const payload = response([day('2025-06-20'), day('2025-06-19', {two_board: twoBoard, seven_over: sevenOver})], {
    window: {
      length: 30,
      date_list: ['20250620', '20250619'],
      board_caps: {two_board: 1, seven_over: 1, total: 1}
    }
  });
  const out = await loadLadder('k', async () => ok(payload));
  assert.equal(out.days[1].stocks.length, 11);
  assert.equal(out.days[1].stocks.filter(s => s.level === 2).length, 8);
  assert.deepEqual(out.days[1].stocks.filter(s => s.level >= 7).map(s => s.level), [7, 8, 12]);
  assert.deepEqual(out.days[1].stocks.filter(s => s.level >= 7).map(s => s.next), [true, false, null]);
});

test('sorts days newest first even when upstream item order differs', async () => {
  const out = await loadLadder('k', async () => ok(response([
    day('2025-06-18', {two_board: [row('000001.SZ', 2, true)]}),
    day('2025-06-20', {two_board: [row('000002.SZ', 2, false)]}),
    day('2025-06-19', {two_board: [row('000003.SZ', 2, null)]})
  ])));
  assert.deepEqual(out.days.map(d => d.date), ['2025-06-20', '2025-06-19', '2025-06-18']);
  assert.deepEqual(out.days.map(d => d.stocks[0].code), ['000002.SZ', '000003.SZ', '000001.SZ']);
});

test('supports empty boards, empty item lists and omitted empty buckets', async () => {
  const emptyDay = await loadLadder('k', async () => ok(response([
    {date: '20250620', boards: emptyBoards()}
  ])));
  assert.deepEqual(emptyDay.days, [{date: '2025-06-20', stocks: []}]);

  const omittedBuckets = await loadLadder('k', async () => ok(response([
    {date: '20250620', boards: {two_board: [row('600001.SH', 2, null)]}}
  ])));
  assert.deepEqual(omittedBuckets.days[0].stocks, [
    {code: '600001.SH', name: '示例600', level: 2, next: null}
  ]);

  await assert.rejects(loadLadder('k', async () => ok(response([], {
    window: {length: 30, date_list: ['20250620', '20250619'], board_caps: {}}
  }))), /不完整/);

  const emptyWindow = await loadLadder('k', async () => ok({
    timestamp: now, window: {length: 0, date_list: [], board_caps: {}}, item: []
  }));
  assert.deepEqual(emptyWindow, {timestamp: now, days: []});
});

test('rejects invalid timestamps, windows, dates and duplicate dates', async () => {
  const reply = (data: unknown): GetJson => async () => ok(data);

  await assert.rejects(loadLadder('k', async () => ok(null)), /格式异常/);
  await assert.rejects(loadLadder('k', async () => ok([])), /格式异常/);
  for (const timestamp of [0, -1, 1.5, '1700000000000', null, undefined])
    await assert.rejects(loadLadder('k', reply(response([], {timestamp}))), /格式异常/, 'timestamp ' + String(timestamp));

  const good = day('2025-06-20', {two_board: [row('600001.SH', 2, null)]});
  const windowCases: [string, unknown, RegExp][] = [
    ['missing window', undefined, /格式异常/],
    ['null window', null, /格式异常/],
    ['array window', [], /格式异常/],
    ['missing length', {date_list: ['20250620']}, /格式异常/],
    ['negative length', {length: -1, date_list: []}, /格式异常/],
    ['fractional length', {length: 1.5, date_list: []}, /格式异常/],
    ['string length', {length: '30', date_list: []}, /格式异常/],
    ['missing date_list', {length: 30}, /窗口日期/],
    ['object date_list', {length: 30, date_list: {}}, /窗口日期/],
    ['invalid calendar date', {length: 30, date_list: ['20250230']}, /窗口日期无效/],
    ['invalid dashed date', {length: 30, date_list: ['2025-02-29']}, /窗口日期无效/],
    ['same date in both formats', {length: 30, date_list: ['20250620','2025-06-20']}, /窗口日期重复/],
    ['non-string date', {length: 30, date_list: [20250620]}, /窗口日期无效/],
    ['duplicate date_list', {length: 30, date_list: ['20250620', '20250620']}, /窗口日期重复/],
    ['more dates than length', {length: 1, date_list: ['20250620', '20250619']}, /窗口日期数量/]
  ];
  for (const [name, windowMeta, pattern] of windowCases) {
    if (name === 'missing window') {
      const data = response([good]);
      delete (data as {window?: unknown}).window;
      await assert.rejects(loadLadder('k', reply(data)), pattern, name);
    } else {
      await assert.rejects(loadLadder('k', reply(response([good], {window: windowMeta}))), pattern, name);
    }
  }

  await assert.rejects(loadLadder('k', reply(response({}))), /格式异常/);
  await assert.rejects(loadLadder('k', reply(response([null]))), /格式异常/);
  await assert.rejects(loadLadder('k', reply(response([day('2025-02-30')]))), /日期无效/);
  const live = await loadLadder('k', reply(response([{...good, date: '2025-06-20'}])));
  assert.equal(live.days[0].date, '2025-06-20');
  await assert.rejects(loadLadder('k', reply(response([{...good, date: '2025-02-30'}]))), /日期无效/);
  await assert.rejects(loadLadder('k', reply(response([good, good]))), /日期重复/);
  await assert.rejects(loadLadder('k', reply(response([day('2025-06-17')]))), /不在30日窗口/);
  await assert.rejects(loadLadder('k', reply(response([{...good, date: undefined}]))), /日期无效/);
});

test('rejects malformed boards and stock rows without filling defaults', async () => {
  const single = (rawDay: unknown): GetJson => async () => ok(response([rawDay]));
  const withBoards = (boards: unknown): GetJson => single({date: '20250620', boards});
  const withRow = (patch: Record<string, unknown>, bucket = 'two_board', boardNum = 2): GetJson =>
    withBoards({[bucket]: [row('600001.SH', boardNum, null, patch)]});

  await assert.rejects(loadLadder('k', withBoards(null)), /连板分档/);
  await assert.rejects(loadLadder('k', withBoards([])), /连板分档/);
  await assert.rejects(loadLadder('k', withBoards({two_board: {}})), /连板分档/);
  await assert.rejects(loadLadder('k', withBoards({two_board: null})), /连板分档/);
  await assert.rejects(loadLadder('k', withBoards({seven_over: 'none'})), /连板分档/);
  await assert.rejects(loadLadder('k', withBoards({two_board: [null]})), /个股数据格式异常/);
  await assert.rejects(loadLadder('k', withBoards({two_board: ['600001.SH']})), /个股数据格式异常/);

  const rowCases: [string, GetJson, RegExp][] = [
    ['missing code', withRow({thscode: undefined}), /代码/],
    ['blank code', withRow({thscode: '  '}), /代码/],
    ['non-string code', withRow({thscode: 600001}), /代码/],
    ['missing name', withRow({name: undefined}), /名称/],
    ['blank name', withRow({name: ' '}), /名称/],
    ['non-string name', withRow({name: 123}), /名称/],
    ['missing board_num', withRow({board_num: undefined}), /连板/],
    ['null board_num', withRow({board_num: null}), /连板/],
    ['fractional board_num', withRow({board_num: 2.5}), /连板/],
    ['string board_num', withRow({board_num: '2'}), /连板/],
    ['one-board stock', withRow({board_num: 1}), /连板/],
    ['bucket mismatch', withRow({board_num: 3}, 'two_board', 2), /分档/],
    ['six in seven_over', withRow({board_num: 6}, 'seven_over', 6), /分档/],
    ['missing seal_nextday', withRow({seal_nextday: undefined}), /封板/],
    ['numeric next', withRow({seal_nextday: 1}), /封板/],
    ['string next', withRow({seal_nextday: 'true'}), /封板/]
  ];
  for (const [name, get, pattern] of rowCases)
    await assert.rejects(loadLadder('k', get), pattern, name);

  const duplicateInBucket = row('600001.SH', 2, true);
  await assert.rejects(loadLadder('k', withBoards({two_board: [duplicateInBucket, duplicateInBucket]})), /代码重复/);
  await assert.rejects(loadLadder('k', withBoards({
    two_board: [row('600001.SH', 2, true)],
    three_board: [row('600001.SH', 3, false)]
  })), /代码重复/);
});

test('allows the same stock code on different days', async () => {
  const stock = row('603986.SH', 2, null);
  const out = await loadLadder('k', async () => ok(response([
    day('2025-06-20', {two_board: [stock]}),
    day('2025-06-19', {two_board: [row('603986.SH', 2, true)]})
  ])));
  assert.equal(out.days.length, 2);
  assert.equal(out.days[0].stocks[0].code, '603986.SH');
  assert.equal(out.days[1].stocks[0].code, '603986.SH');
});

test('validates before fetching without a key and propagates sanitized upstream errors', async () => {
  let calls = 0;
  const get: GetJson = async () => { calls++; return ok(response([])); };
  await assert.rejects(loadLadder('', get), /FUYAO_API_KEY/);
  assert.equal(calls, 0);

  await assert.rejects(loadLadder('private-key', async () => ({code: 2003, message: 'private-key-upstream'})),
    (error: Error) => error.message.includes('缺少行情权限') && !error.message.includes('private-key'));
  await assert.rejects(loadLadder('private-key', async () => ({code: 4001, message: 'private-key-upstream'})),
    (error: Error) => error.message.length > 0 && !error.message.includes('private-key'));
  await assert.rejects(loadLadder('private-key', async () => ({code: 5001, message: 'private-key-upstream'})),
    (error: Error) => error.message.includes('连板天梯') && !error.message.includes('private-key'));
  await assert.rejects(loadLadder('private-key', async () => ({code: 0})), /格式异常/);
  await assert.rejects(loadLadder('private-key', async () => ok({timestamp: now})), /格式异常/);
});

test('shared payload parser validates dates, duplicates, levels and unknown next values', () => {
  const parsed = parseLadderPayload({
    timestamp: now,
    days: [
      {date: '2025-06-19', stocks: [{code: 'A.SH', name: '甲', level: 2, next: false, extra: 'x'}], extra: 'x'},
      {date: '2025-06-20', stocks: [{code: 'B.SZ', name: '乙', level: 8, next: null}]}
    ],
    extra: 'x'
  });
  assert.deepEqual(parsed, {
    timestamp: now,
    days: [
      {date: '2025-06-20', stocks: [{code: 'B.SZ', name: '乙', level: 8, next: null}]},
      {date: '2025-06-19', stocks: [{code: 'A.SH', name: '甲', level: 2, next: false}]}
    ]
  });

  const valid: LadderPayload = {
    timestamp: now,
    days: [{date: '2025-06-20', stocks: [{code: 'A.SH', name: '甲', level: 2, next: true}]}]
  };
  assert.notEqual(parseLadderPayload(valid), null);
  assert.equal(parseLadderPayload({...valid, timestamp: 0}), null);
  assert.equal(parseLadderPayload({...valid, days: [{...valid.days[0], date: '2025-02-30'}]}), null);
  assert.equal(parseLadderPayload({...valid, days: [valid.days[0], valid.days[0]]}), null);
  assert.equal(parseLadderPayload({
    ...valid, days: [{date: '2025-06-20', stocks: [
      {code: 'A.SH', name: '甲', level: 2, next: true},
      {code: 'A.SH', name: '乙', level: 3, next: false}
    ]}]
  }), null);
  assert.equal(parseLadderPayload({
    ...valid, days: [{date: '2025-06-20', stocks: [{code: 'A.SH', name: '甲', level: 1, next: true}]}]
  }), null);
  assert.equal(parseLadderPayload({
    ...valid, days: [{date: '2025-06-20', stocks: [{code: 'A.SH', name: '甲', level: 2, next: undefined}]}]
  }), null);
  assert.equal(parseLadderPayload({
    ...valid, days: [{date: '2025-06-20', stocks: [{code: ' ', name: '甲', level: 2, next: null}]}]
  }), null);
});

test('promotion rates count only known outcomes and expose effective sample sizes', () => {
  const payload: LadderPayload = {
    timestamp: now,
    days: [
      {date: '2025-06-20', stocks: [
        {code: 'LATEST2.SH', name: '最新二板', level: 2, next: null},
        {code: 'LATEST7.SZ', name: '最新七板', level: 7, next: null}
      ]},
      {date: '2025-06-19', stocks: [
        {code: 'TWO-OK.SH', name: '二进三成功', level: 2, next: true},
        {code: 'TWO-FAIL.SZ', name: '二进三失败', level: 2, next: false},
        {code: 'TWO-UNKNOWN.SH', name: '二板未知', level: 2, next: null},
        {code: 'THREE-OK.SH', name: '三进四成功', level: 3, next: true},
        {code: 'SEVEN-FAIL.SZ', name: '八板断板', level: 8, next: false},
        {code: 'SEVEN-OK.SH', name: '九板晋级', level: 9, next: true}
      ]}
    ]
  };
  const stats = ladderPromotions(payload.days);
  assert.deepEqual(stats.map(s => s.promotion), ['二进三', '三进四', '四进五', '五进六', '六进七', '七板以上晋级']);

  const two = stats.find(s => s.tier === 'two_board')!;
  assert.deepEqual({promoted: two.promoted, broken: two.broken, unknown: two.unknown, sample: two.sample, rate: two.rate},
    {promoted: 1, broken: 1, unknown: 2, sample: 2, rate: 0.5});

  const three = stats.find(s => s.tier === 'three_board')!;
  assert.deepEqual({promoted: three.promoted, broken: three.broken, unknown: three.unknown, sample: three.sample, rate: three.rate},
    {promoted: 1, broken: 0, unknown: 0, sample: 1, rate: 1});

  const seven = stats.find(s => s.tier === 'seven_over')!;
  assert.deepEqual({promoted: seven.promoted, broken: seven.broken, unknown: seven.unknown, sample: seven.sample, rate: seven.rate},
    {promoted: 1, broken: 1, unknown: 1, sample: 2, rate: 0.5});

  for (const key of ['four_board', 'five_board', 'six_board'] as const) {
    const row = stats.find(s => s.tier === key)!;
    assert.equal(row.sample, 0);
    assert.equal(row.rate, null);
  }
});

test('tier helpers and compact date parsing reject invalid input', () => {
  assert.equal(ladderTierOf(1), null);
  assert.equal(ladderTierOf(2), 'two_board');
  assert.equal(ladderTierOf(6), 'six_board');
  assert.equal(ladderTierOf(7), 'seven_over');
  assert.equal(ladderTierOf(12), 'seven_over');
  assert.equal(ladderTierOf(2.5), null);

  assert.equal(standardLadderDate('20250620'), '2025-06-20');
  assert.equal(standardLadderDate('20250228'), '2025-02-28');
  assert.equal(standardLadderDate('20250229'), null);
  assert.equal(standardLadderDate('20250230'), null);
  assert.equal(standardLadderDate('2025-06-20'), '2025-06-20');
  assert.equal(standardLadderDate('2025062'), null);
  assert.equal(standardLadderDate(20250620), null);
});

test('demo ladder is local, deterministic, 30 days newest-first and keeps latest outcomes unknown', () => {
  const demo = demoLadder();
  assert.deepEqual(demo, demoLadder());
  assert.equal(demo.timestamp, Date.parse('2026-12-08T15:00:00+08:00'));
  assert.equal(demo.days.length, 30);
  assert.equal(demo.days[0].date, '2026-12-08');
  assert.notEqual(parseLadderPayload(demo), null);

  for (let i = 0; i < demo.days.length; i++) {
    const current = demo.days[i];
    assert.match(current.date, /^\d{4}-\d{2}-\d{2}$/);
    if (i > 0) assert.ok(current.date < demo.days[i - 1].date);
    const codes = new Set(current.stocks.map(s => s.code));
    assert.equal(codes.size, current.stocks.length);
    assert.ok(current.stocks.length > 0);
    for (const stock of current.stocks) {
      assert.match(stock.code, /^\d{6}\.(SH|SZ)$/);
      assert.ok(stock.name.length > 0);
      assert.ok(Number.isSafeInteger(stock.level) && stock.level >= 2);
      assert.ok(stock.next === true || stock.next === false || stock.next === null);
    }
    if (i === 0) assert.ok(current.stocks.every(s => s.next === null));
    else for (const stock of current.stocks) {
      assert.equal(stock.next, demo.days[i - 1].stocks.some(
        next => next.code === stock.code && next.level === stock.level + 1));
    }
  }

  const stats = ladderPromotions(demo.days);
  assert.ok(stats.some(s => s.sample > 0 && s.rate !== null));
  assert.ok(stats.some(s => s.unknown > 0));
  assert.ok(stats.some(s => s.tier === 'seven_over' && s.promoted > 0 && s.broken > 0));
});

test('parseLadder is exported for pure validation checks', () => {
  const out = parseLadder(response([day('2025-06-20', {two_board: [row('600001.SH', 2, null)]})]));
  assert.equal(out.days[0].date, '2025-06-20');
  assert.equal(out.days[0].stocks[0].level, 2);
});
