import test from 'node:test';
import assert from 'node:assert/strict';
import {breadth, temperatureReason, temperatureScore} from '../../src/shared/sentiment-stats.ts';
import {sentiment, history, sharedTape} from '../../server/market-feed.ts';
import type {GetJson} from '../../server/providers.ts';
import type {BoardStats, MarketSnapshot} from '../../src/shared/types.ts';

const day = '2026-12-08';
const at = (clock: string, date = day) => Date.parse(date + 'T' + clock + '+08:00');
const ok = (data: unknown) => ({code: 0, data});

const boardPath = '/api/a-share/special-data/limit-up-statistics';
const pricePath = '/api/a-share/prices/snapshot';
const calendarPath = '/api/a-share/calendar/trading-days';

const rawBoard = {
  timestamp: at('15:30:00'), trade_date: day, seal_rate: 0.6, limit_up_stock_count: 6,
  open_stock_count: 4, touched_limit_up_stock_count: 10, page_boards: [
    {board_level: 'one', stock_count: 3, promotion_rate: null},
    {board_level: 'two', stock_count: 2, promotion_rate: 0},
    {board_level: 'five_plus', stock_count: 1, promotion_rate: 0.5}
  ], exact_boards: [{board_num: 7, stock_count: 1}, {board_num: 9, stock_count: 0}]
};
const boardStats: BoardStats = {
  date: day, timestamp: at('15:30:00'), sealed: 6, opened: 4, touched: 10, sealRate: .6, highest: 7,
  levels: [
    {level: 1, count: 3, rate: null}, {level: 2, count: 2, rate: 0}, {level: 3, count: null, rate: null},
    {level: 4, count: null, rate: null}, {level: 5, count: 1, rate: .5}
  ]
};
const row = (v: number | null | undefined, i: number, turnover: number | null = 123, volume = 120) => ({
  thscode: i + '.SH', volume, price_change_ratio_pct: v, turnover
});
const rows = [-3, 0, 1, 7].map((v, i) => row(v, i));
const marketStats = (over: Partial<MarketSnapshot> = {}): MarketSnapshot => ({
  date: day, timestamp: at('15:30:00'), up: 2, down: 1, flat: 1, total: 4, universe: 4,
  median: .5, turnover: 492, bins: [0, 0, 0, 0, 4, 0, 0, 0, 0], ...over
});
const calendarOk = ok({item: [{date: '20261208'}]});

test('Turnover ignores price-change validity but never shows an incomplete total', () => {
  const rowsWithMissingChange = [...rows, row(null, 4, 25), row(undefined, 5, 5)];
  const out = breadth(rowsWithMissingChange);
  assert.equal(out.total, 4);
  assert.equal(out.bins.reduce((a, b) => a + b, 0), 4);
  assert.equal(out.turnover, 492 + 25 + 5);

  assert.equal(breadth([...rows, row(null, 4, null)]).turnover, null);
  assert.equal(breadth([...rows, row(null, 4, -1)]).turnover, null);
  // Zero-volume rows are not traded and do not affect turnover.
  assert.equal(breadth([...rows, row(null, 4, 25, 0)]).turnover, 492);
  // Duplicate codes are counted once even when price change is missing.
  const duplicate = row(null, 4, 25);
  assert.equal(breadth([...rows, duplicate, duplicate]).turnover, 492 + 25);
});

test('Temperature scoring blocks obvious intraday gaps and unverified calendar dates', () => {
  const normalBoard = {...boardStats, timestamp: at('15:30:00')};
  assert.equal(temperatureScore(normalBoard, marketStats()), 54);
  assert.equal(temperatureReason(normalBoard, marketStats()), null);

  // 10:00 limit-up statistics vs 14:55 snapshot pages on the same trade date.
  const earlyBoard = {...boardStats, timestamp: at('10:00:00')};
  const intradayMarket = marketStats({
    timestamp: at('14:56:00'), earliestTimestamp: at('14:55:00'), latestTimestamp: at('14:56:00')
  });
  assert.equal(temperatureScore(earlyBoard, intradayMarket), null);
  assert.match(temperatureReason(earlyBoard, intradayMarket)!, /15 分钟/);

  // Both intraday within the engineering 15-minute threshold can still be scored.
  const closeBoard = {...boardStats, timestamp: at('14:50:00')};
  const closeMarket = marketStats({
    timestamp: at('14:55:00'), earliestTimestamp: at('14:52:00'), latestTimestamp: at('14:55:00')
  });
  assert.equal(temperatureScore(closeBoard, closeMarket), 54);

  // A pre-close board with a post-close snapshot is a stale intraday mix, not a final close.
  const postCloseMarket = marketStats({
    timestamp: at('15:05:00'), earliestTimestamp: at('15:00:00'), latestTimestamp: at('15:05:00')
  });
  assert.equal(temperatureScore(earlyBoard, postCloseMarket), null);

  // After close, or a weekend snapshot mapped by the calendar, different ready times are fine.
  const friday = '2026-12-25';
  const fridayBoard = {...boardStats, date: friday, timestamp: at('15:00:00', friday)};
  const saturdayMarket = marketStats({
    date: friday, timestamp: at('22:04:00', '2026-12-26'),
    earliestTimestamp: at('22:04:00', '2026-12-26'), latestTimestamp: at('22:05:00', '2026-12-26'),
    calendarVerified: true
  });
  assert.equal(temperatureScore(fridayBoard, saturdayMarket), 54);

  assert.equal(temperatureScore(normalBoard, marketStats({calendarVerified: false})), null);
  assert.match(temperatureReason(normalBoard, marketStats({calendarVerified: false}))!, /核实/);
  assert.match(temperatureReason(normalBoard, marketStats({date: '2026-12-07'}))!, /日期不同/);
});

test('Snapshot keeps earliest and latest ready times; intraday mixed-day data is not scored', async () => {
  const offsets: number[] = [];
  const out = await sentiment('extra', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok({...rawBoard, timestamp: at('10:00:00')});
    if (url.pathname === calendarPath) return calendarOk;
    assert.equal(url.pathname, pricePath);
    const offset = Number(url.searchParams.get('offset'));
    offsets.push(offset);
    return ok({
      total: 4, item: rows.slice(offset, offset + 2),
      timestamp: offset === 0 ? at('14:55:00') : at('14:56:00')
    });
  });
  assert.deepEqual(offsets, [0, 2]);
  assert.equal(out.market!.timestamp, at('14:56:00'));
  assert.equal(out.market!.earliestTimestamp, at('14:55:00'));
  assert.equal(out.market!.latestTimestamp, at('14:56:00'));
  assert.equal(out.market!.calendarVerified, true);
  assert.equal(temperatureScore(out.board, out.market), null);
  assert.ok(out.warnings.some(w => /15 分钟/.test(w)));
});

test('Snapshot pagination tolerates a one-stock live total drift between pages, never a cross-day mix', async () => {
  const out = await sentiment('drift', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok(rawBoard);
    if (url.pathname === calendarPath) return calendarOk;
    const offset = Number(url.searchParams.get('offset'));
    return ok({total: offset === 0 ? 5 : 4, item: rows.slice(offset, offset + 2), timestamp: at('15:30:00')});
  });
  assert.equal(out.market!.total, 4);
  assert.equal(out.market!.universe, 4);
  assert.deepEqual(out.warnings, []);

  const mixed = await sentiment('cross-day', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok(rawBoard);
    if (url.pathname === calendarPath) return calendarOk;
    const offset = Number(url.searchParams.get('offset'));
    return ok({
      total: 4, item: rows.slice(offset, offset + 2),
      timestamp: offset === 0 ? at('15:30:00') : at('15:30:00', '2026-12-09')
    });
  });
  assert.equal(mixed.market, null);
  assert.match(mixed.warnings[0], /跨日/);
});

test('Calendar failure leaves the date unverified and blocks scoring; auth and limits are not swallowed', async () => {
  const out = await sentiment('extra', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok(rawBoard);
    if (url.pathname === calendarPath) return {code: 2003};
    return ok({total: 4, item: rows, timestamp: at('15:30:00')});
  });
  assert.equal(out.market!.date, day);
  assert.equal(out.market!.calendarVerified, false);
  assert.equal(temperatureScore(out.board, out.market), null);
  assert.ok(out.warnings.some(w => /未核实/.test(w)));

  let calendarCalls = 0;
  await assert.rejects(sentiment('extra', async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok(rawBoard);
    if (url.pathname === calendarPath) {
      calendarCalls++;
      return {code: 4001, message: 'daily_limited'};
    }
    return ok({total: 4, item: rows, timestamp: at('15:30:00')});
  }), (e: Error) => !e.message.includes('daily_limited'));
  assert.equal(calendarCalls, 1);

  let calls = 0;
  await assert.rejects(sentiment('extra', async raw => {
    calls++;
    return new URL(raw).pathname === boardPath ? ok(rawBoard) : {code: 4001};
  }), (e: Error) => !e.message.includes('private-test'));
  assert.equal(calls, 2);
});

test('A shared tape keeps quotes server-side, coalesces scans and expires at the close', async t => {
  let clock = at('14:59:50'), scans = 0;
  t.mock.method(Date, 'now', () => clock);
  const get: GetJson = async raw => {
    const url = new URL(raw);
    if (url.pathname === boardPath) return ok(rawBoard);
    if (url.pathname === calendarPath) return calendarOk;
    scans++;
    return ok({total: 4, item: rows, timestamp: clock});
  };
  const tape = sharedTape('extra', get);
  const [first, second] = await Promise.all([tape(), tape()]);
  assert.equal(first, second);
  assert.equal(first.quotes.get('0.SH')?.change, -3);
  assert.equal(first.market.date, day);
  assert.equal(first.market.total, 4);
  const result = await sentiment('extra', get, tape);
  assert.equal(first.market, result.market);
  assert.doesNotMatch(JSON.stringify(result), /thscode|quotes/);
  assert.equal(scans, 1);
  clock = at('15:00:01');
  assert.equal((await tape()).market.timestamp, clock);
  assert.equal(scans, 2);
  clock += 61000;
  await tape();
  assert.equal(scans, 3);
});

const historyDates = ['20261124', '20261125', '20261126', '20261127', '20261130',
  '20261201', '20261202', '20261203', '20261204', '20261207'];

test('History reuses successful dates and keeps nine sessions when the latest returns 3002', async () => {
  const boardCalls: string[] = [];
  let latestReady = false;
  const get: GetJson = async raw => {
    const url = new URL(raw);
    if (url.pathname === calendarPath) return ok({item: historyDates.map(date => ({date}))});
    assert.equal(url.pathname, boardPath);
    const date = url.searchParams.get('date')!;
    boardCalls.push(date);
    if (date === '2026-12-07' && !latestReady) return {code: 3002};
    return ok({...rawBoard, trade_date: date});
  };
  const now = at('15:30:00');
  const first = await history('extra-history', get, now - 3600000);
  assert.equal(first.days.length, 9);
  assert.deepEqual(first.days.map(d => d.date), ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27',
    '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']);
  assert.deepEqual(first.missing, ['2026-12-07']);
  assert.deepEqual(first.dates, historyDates.map(d => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6)));
  assert.equal(first.warnings?.length, 1);
  assert.equal(boardCalls.length, 10);

  latestReady = true;
  const second = await history('extra-history', get, now - 3600000);
  assert.equal(second.days.length, 10);
  assert.equal(second.warnings, undefined);
  assert.equal(second.missing, undefined);
  // Only the previously unavailable latest session is requested again.
  assert.deepEqual(boardCalls.slice(10), ['2026-12-07']);
});

test('History caches are isolated by injected get; date mismatch and limits still fail', async () => {
  const calendar = ok({item: historyDates.map(date => ({date}))});
  const get: GetJson = async raw => {
    const url = new URL(raw);
    if (url.pathname === calendarPath) return calendar;
    return ok({...rawBoard, trade_date: url.searchParams.get('date')});
  };
  const okResult = await history('extra-isolation', get, at('15:30:00') - 3600000);
  assert.equal(okResult.days.length, 10);

  let mismatches = 0;
  const mismatch: GetJson = async raw => {
    const url = new URL(raw);
    if (url.pathname === calendarPath) return calendar;
    mismatches++;
    return ok(rawBoard);
  };
  await assert.rejects(history('extra-isolation', mismatch, at('15:30:00') - 3600000), /日期与请求/);
  assert.equal(mismatches, 1);

  for (const code of [4001, 2001]) {
    let boardCalls = 0;
    const failing: GetJson = async raw => {
      const url = new URL(raw);
      if (url.pathname === calendarPath) return calendar;
      boardCalls++;
      if (boardCalls === 3) return {code, message: 'private-test'};
      return ok({...rawBoard, trade_date: url.searchParams.get('date')});
    };
    await assert.rejects(history('extra-stop-' + code, failing, at('15:30:00') - 3600000),
      (e: Error) => !e.message.includes('private-test'));
    assert.equal(boardCalls, 3);
  }
});
