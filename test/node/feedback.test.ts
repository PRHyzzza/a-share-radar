import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateFeedback, demoFeedback, feedbackGroups, feedbackLabels, readFeedback
} from '../../src/shared/feedback.ts';
import type {FeedbackStock} from '../../src/shared/feedback.ts';

const date = '2026-12-08';
const now = Date.parse('2026-12-08T15:05:00+08:00');

const stock = (code: string, patch: Partial<FeedbackStock> = {}): FeedbackStock => {
  const base: FeedbackStock = {
    code,
    name: '样本' + code.slice(0, 6),
    change: null,
    auction: null,
    down: null,
    streak: null
  };
  return {...base, ...patch};
};

const close = (actual: number | null, expected: number, eps = 1e-9): boolean =>
  actual != null && Math.abs(actual - expected) < eps;

test('aggregateFeedback computes all six metrics with valid/total samples and keeps zero', () => {
  const sealed = [
    stock('600001.SH', {change: 10, auction: 2, down: false, streak: 1}),
    stock('000002.SZ', {change: 0, auction: 0, down: false, streak: 2}),
    stock('300003.SZ', {change: -5, auction: null, down: true, streak: 2}),
    stock('600004.SH', {change: null, auction: -1, down: null, streak: 3}),
    stock('688005.SH', {change: 6, auction: null, down: false, streak: 2}),
    stock('002006.SZ', {change: 8, auction: 4, down: false, streak: null})
  ];
  const broken = [
    stock('600011.SH', {change: 6.12}),
    stock('300012.SZ', {change: -2.3}),
    stock('002013.SZ', {change: null})
  ];
  const failed = [
    stock('600021.SH', {change: 0}),
    stock('000022.SZ', {change: -10})
  ];
  const stats = aggregateFeedback({sealed, broken, failed});

  // 昨涨停平均涨幅: (10 + 0 - 5 + 6 + 8) / 5, one null excluded from valid but kept in total.
  assert.ok(close(stats.sealedAvg.value, 3.8), 'sealed average');
  assert.equal(stats.sealedAvg.valid, 5);
  assert.equal(stats.sealedAvg.total, 6);
  assert.equal(stats.sealedAvg.available, true);

  // 昨涨停竞价均值: (2 + 0 - 1 + 4) / 4.
  assert.ok(close(stats.sealedAuction.value, 1.25), 'sealed auction average');
  assert.equal(stats.sealedAuction.valid, 4);
  assert.equal(stats.sealedAuction.total, 6);

  // 连板股仅取 streak >= 2：0、-5、null、6 → 有效 3，上涨 1。
  assert.ok(close(stats.continuationUp.value, 1 / 3), 'continuation up ratio');
  assert.equal(stats.continuationUp.valid, 3);
  assert.equal(stats.continuationUp.total, 4);

  // 昨断板平均涨幅: (0 - 10) / 2，零涨幅计入有效样本。
  assert.ok(close(stats.failedAvg.value, -5), 'failed average');
  assert.equal(stats.failedAvg.valid, 2);
  assert.equal(stats.failedAvg.total, 2);

  // 昨炸板平均涨幅: (6.12 - 2.3) / 2。
  assert.ok(close(stats.brokenAvg.value, 1.91), 'broken average');
  assert.equal(stats.brokenAvg.valid, 2);
  assert.equal(stats.brokenAvg.total, 3);

  // 昨涨停今日跌停数: only down === true counts; null down is unknown but remains in total.
  assert.deepEqual(stats.sealedDown, {value: 1, valid: 5, total: 6, available: true});
});

test('null groups are unavailable, empty groups are real samples, and missing values never become zero', () => {
  const none = aggregateFeedback({sealed: null, broken: [], failed: null});
  for (const key of ['sealedAvg', 'sealedAuction', 'continuationUp', 'sealedDown', 'failedAvg'] as const)
    assert.deepEqual(none[key], {value: null, valid: 0, total: 0, available: false}, key);
  assert.deepEqual(none.brokenAvg, {value: null, valid: 0, total: 0, available: true});

  const empty = aggregateFeedback({sealed: [], broken: null, failed: []});
  assert.deepEqual(empty.sealedAvg, {value: null, valid: 0, total: 0, available: true});
  assert.deepEqual(empty.sealedAuction, {value: null, valid: 0, total: 0, available: true});
  assert.deepEqual(empty.continuationUp, {value: null, valid: 0, total: 0, available: true});
  // An available empty 昨涨停 group genuinely has zero limit-down stocks.
  assert.deepEqual(empty.sealedDown, {value: 0, valid: 0, total: 0, available: true});
  assert.deepEqual(empty.failedAvg, {value: null, valid: 0, total: 0, available: true});

  // A non-empty group whose fields are all unknown yields null, not zero.
  const unknown = aggregateFeedback({
    sealed: [stock('600001.SH', {streak: 2})], broken: [stock('600002.SH')], failed: null
  });
  assert.deepEqual(unknown.sealedAvg, {value: null, valid: 0, total: 1, available: true});
  assert.deepEqual(unknown.sealedAuction, {value: null, valid: 0, total: 1, available: true});
  assert.deepEqual(unknown.continuationUp, {value: null, valid: 0, total: 1, available: true});
  // streak is known (>= 2) but change is missing: counted in total, not in valid.
  assert.deepEqual(unknown.sealedDown, {value: null, valid: 0, total: 1, available: true});
  assert.deepEqual(unknown.brokenAvg, {value: null, valid: 0, total: 1, available: true});

  const zeros = aggregateFeedback({
    sealed: [stock('600001.SH', {change: 0, auction: 0, down: false, streak: 2})],
    broken: [], failed: null
  });
  assert.deepEqual(zeros.sealedAvg, {value: 0, valid: 1, total: 1, available: true});
  assert.deepEqual(zeros.sealedAuction, {value: 0, valid: 1, total: 1, available: true});
  // Zero change is a valid sample but is not an "up" stock.
  assert.deepEqual(zeros.continuationUp, {value: 0, valid: 1, total: 1, available: true});
  assert.deepEqual(zeros.sealedDown, {value: 0, valid: 1, total: 1, available: true});
});

test('readFeedback enforces the requested date, strips unknown fields and preserves null vs empty groups', () => {
  const body = {
    date,
    previous: '2026-12-07',
    timestamp: now,
    secret: 'hidden-top',
    sealed: [{code: '600001.SH', name: '样本股份', change: 0, auction: null, down: false, streak: 2, secret: 'hidden-row'}],
    broken: [],
    failed: null,
    warnings: ['昨日断板数据不可用。'],
    extra: 'hidden-extra'
  };
  const parsed = readFeedback(body, date);
  assert.ok(parsed);
  assert.deepEqual(Object.keys(parsed).sort(), ['broken', 'date', 'failed', 'previous', 'sealed', 'timestamp', 'warnings']);
  assert.deepEqual(parsed, {
    date,
    previous: '2026-12-07',
    timestamp: now,
    sealed: [{code: '600001.SH', name: '样本股份', change: 0, auction: null, down: false, streak: 2}],
    broken: [],
    failed: null,
    warnings: ['昨日断板数据不可用。']
  });
  assert.doesNotMatch(JSON.stringify(parsed), /hidden/);
});

test('readFeedback rejects date mismatch, malformed groups and malformed rows', () => {
  const valid = (patch: Record<string, unknown> = {}) => ({
    date, previous: '2026-12-07', timestamp: now, sealed: [], broken: [], failed: [], warnings: [], ...patch
  });
  const row = (patch: Record<string, unknown> = {}) => ({
    code: '600001.SH', name: '样本股份', change: 1, auction: 0, down: false, streak: 1, ...patch
  });

  assert.equal(readFeedback(valid(), '2026-12-07'), null, 'different date');
  for (const bad of [null, undefined, 'text', 42, []])
    assert.equal(readFeedback(bad, date), null, 'non-object body');

  const topCases: [string, Record<string, unknown>][] = [
    ['missing previous', {previous: undefined}],
    ['numeric previous', {previous: 20261207}],
    ['string timestamp', {timestamp: String(now)}],
    ['fractional timestamp', {timestamp: now + 0.5}],
    ['negative timestamp', {timestamp: -1}],
    ['missing warnings', {warnings: undefined}],
    ['non-array warnings', {warnings: 'none'}],
    ['non-string warning', {warnings: ['ok', 1]}],
    ['missing sealed group', {sealed: undefined}],
    ['object group', {broken: {}}],
    ['string group', {failed: 'none'}]
  ];
  for (const [name, patch] of topCases)
    assert.equal(readFeedback(valid(patch), date), null, name);

  const rowCases: [string, unknown][] = [
    ['null row', null],
    ['text row', 'row'],
    ['blank code', row({code: ' '})],
    ['numeric code', row({code: 600001})],
    ['blank name', row({name: ' '})],
    ['missing change', row({change: undefined})],
    ['string change', row({change: '1'})],
    ['numeric auction NaN', row({auction: Number.NaN})],
    ['string down', row({down: 'false'})],
    ['missing down', row({down: undefined})],
    ['missing streak', row({streak: undefined})]
  ];
  for (const [name, item] of rowCases)
    assert.equal(readFeedback(valid({sealed: [item]}), date), null, name);

  assert.equal(readFeedback(valid({broken: [row(), row()]}), date), null, 'duplicate code in group');

  assert.equal(readFeedback(valid({previous: ''}), date), null);
  // Valid nulls and a zero streak remain usable with a verified session.
  const ok = readFeedback(valid({
    sealed: [row({change: null, auction: null, down: null, streak: null})],
    failed: [row({code: '000002.SZ', streak: 0})]
  }), date);
  assert.ok(ok);
  assert.equal(ok.previous, '2026-12-07');
  assert.equal(ok.failed?.[0].streak, 0);
});

test('demoFeedback is local, weekday-aware and consistent with readFeedback', () => {
  const payload = demoFeedback(date);
  assert.equal(payload.date, date);
  assert.equal(payload.previous, '2026-12-07');
  assert.equal(payload.timestamp, Date.parse('2026-12-08T15:00:00+08:00'));
  assert.deepEqual(payload.warnings, []);
  assert.deepEqual(feedbackGroups, ['sealed', 'broken', 'failed']);
  assert.deepEqual(feedbackLabels, {sealed: '昨涨停', broken: '昨炸板', failed: '昨日断板'});

  // Monday and Sunday both point back to Friday.
  assert.equal(demoFeedback('2026-12-07').previous, '2026-12-04');
  assert.equal(demoFeedback('2026-12-06').previous, '2026-12-04');

  assert.ok(payload.sealed && payload.broken && payload.failed);
  const sealed = payload.sealed ?? [], broken = payload.broken ?? [], failed = payload.failed ?? [];
  const all = [...sealed, ...broken, ...failed];
  assert.ok(sealed.length > 0 && broken.length > 0 && failed.length > 0);
  assert.equal(new Set(all.map(row => row.code)).size, all.length);
  for (const row of all) {
    assert.match(row.code, /^\d{6}\.(SH|SZ|BJ)$/);
    assert.ok(row.name.trim().length > 0);
    for (const value of [row.change, row.auction])
      assert.ok(value === null || Number.isFinite(value));
    assert.ok(row.down === null || typeof row.down === 'boolean');
    assert.ok(row.streak === null || (Number.isFinite(row.streak) && row.streak >= 0));
  }

  // Demo samples are copies and round-trip through the validator.
  const again = demoFeedback(date);
  assert.deepEqual(again, payload);
  assert.notEqual(again.sealed, sealed);
  assert.notEqual(again.sealed?.[0], sealed[0]);
  assert.deepEqual(readFeedback(payload, date), payload);
});

test('demo feedback metrics cover zeros, missing samples and limit-down counts', () => {
  const payload = demoFeedback(date);
  const stats = aggregateFeedback(payload);

  assert.ok(close(stats.sealedAvg.value, 2.12), 'sealed average');
  assert.deepEqual([stats.sealedAvg.valid, stats.sealedAvg.total, stats.sealedAvg.available], [6, 7, true]);
  assert.ok(close(stats.sealedAuction.value, -0.42), 'sealed auction average');
  assert.deepEqual([stats.sealedAuction.valid, stats.sealedAuction.total], [5, 7]);
  assert.ok(close(stats.continuationUp.value, 0.25), 'continuation ratio');
  assert.deepEqual([stats.continuationUp.valid, stats.continuationUp.total], [4, 4]);
  assert.ok(close(stats.brokenAvg.value, 3.82 / 3), 'broken average');
  assert.deepEqual([stats.brokenAvg.valid, stats.brokenAvg.total], [3, 4]);
  assert.ok(close(stats.failedAvg.value, -14.41 / 3), 'failed average');
  assert.deepEqual([stats.failedAvg.valid, stats.failedAvg.total], [3, 3]);
  assert.deepEqual(stats.sealedDown, {value: 1, valid: 6, total: 7, available: true});

  const sealed = payload.sealed ?? [];
  assert.ok(sealed.some(row => row.change === 0 && row.auction === 0), 'zero sample');
  assert.ok(sealed.some(row => row.change === null && row.auction === null &&
    row.down === null && row.streak === null), 'missing sample');
  assert.ok(sealed.some(row => row.down === true), 'limit-down sample');
  const broken = payload.broken ?? [];
  assert.ok(broken.some(row => row.change === null), 'broken missing sample');
});
