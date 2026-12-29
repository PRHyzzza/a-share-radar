import test from 'node:test';
import assert from 'node:assert/strict';
import { closeWindow, maxAttempts } from '../../server/close-window.ts';
import type {CloseAttempt as Attempt} from '../../src/shared/brief.ts';

const t = (iso: string) => Date.parse(iso);
const D = '2026-01-05';
const open = t('2026-01-05T15:05:00+08:00');
const rec = (phase: Attempt['phase'], attempts: number, updated: number, date = D): Attempt => ({ date, attempts, updated, phase });

test('UTC 边界按北京时间归日', () => {
  assert.deepEqual(closeWindow(t('2026-01-04T16:05:00Z'), null), {
    date: D, due: false, next: open,
  });
});

test('周末不执行', () => {
  assert.deepEqual(closeWindow(t('2026-01-03T16:00:00+08:00'), null), {
    date: '2026-01-03', due: false, next: null,
  });
});

test('窗口边界', () => {
  assert.equal(closeWindow(t('2026-01-05T15:04:59.999+08:00'), null).due, false);
  assert.equal(closeWindow(open, null).due, true);
  assert.equal(closeWindow(t('2026-01-05T23:54:59.999+08:00'), null).due, true);
  assert.deepEqual(closeWindow(t('2026-01-05T23:55:00+08:00'), null), {
    date: D, due: false, next: null,
  });
});

test('同日 running 冷却后可恢复', () => {
  const u = t('2026-01-05T15:05:00+08:00');
  const last = rec('running', 1, u);
  assert.deepEqual(closeWindow(u + 9 * 60000 + 59999, last), {
    date: D, due: false, next: u + 10 * 60000,
  });
  assert.deepEqual(closeWindow(u + 10 * 60000, last), {
    date: D, due: true, next: u + 10 * 60000,
  });
});

test('三次封顶且终态不重跑', () => {
  assert.equal(maxAttempts, 3);
  const u = t('2026-01-05T15:05:00+08:00');
  const now = t('2026-01-05T16:00:00+08:00');
  assert.deepEqual(closeWindow(now, rec('retry', 3, u)), { date: D, due: false, next: null });
  assert.equal(closeWindow(now, rec('retry', 2, u)).due, true);
  assert.deepEqual(closeWindow(now, rec('saved', 1, u)), { date: D, due: false, next: null });
});

test('跨日不追补', () => {
  const last = rec('saved', 3, t('2026-01-05T16:00:00+08:00'));
  const now = t('2026-01-06T15:06:00+08:00');
  assert.deepEqual(closeWindow(now, last), { date: '2026-01-06', due: true, next: now });
});

test('时钟回拨不可执行', () => {
  const u = t('2026-01-05T15:30:00+08:00');
  const r = closeWindow(u - 60000, rec('running', 1, u));
  assert.equal(r.due, false);
  assert.equal(r.next, u + 10 * 60000);
});
