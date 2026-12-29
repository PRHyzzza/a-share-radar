import test from 'node:test';
import assert from 'node:assert/strict';
import { monitorWindow, slotBounds } from '../../server/monitor-window.ts';
import type { SlotAttempt } from '../../server/monitor-window.ts';

const SH = 8 * 3600_000;
const MON = '2026-01-05';

function at(date: string, hh: number, mm: number, ss = 0): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, ss) - SH;
}

function att(
  slot: SlotAttempt['slot'],
  attempts: number,
  updated: number,
  phase: SlotAttempt['phase'],
): SlotAttempt {
  return { slot, attempts, updated, phase };
}

function day(date: string, attempts: SlotAttempt[] = [], blocked = false) {
  return { date, blocked, attempts };
}

test('slotBounds: Shanghai timezone windows', () => {
  assert.deepEqual(slotBounds(MON, 'auction'), { start: Date.UTC(2026, 0, 5, 1, 25), end: Date.UTC(2026, 0, 5, 1, 30) });
  assert.deepEqual(slotBounds(MON, 'morning'), { start: Date.UTC(2026, 0, 5, 2, 0), end: Date.UTC(2026, 0, 5, 2, 10) });
  assert.deepEqual(slotBounds(MON, 'afternoon'), { start: Date.UTC(2026, 0, 5, 5, 5), end: Date.UTC(2026, 0, 5, 5, 15) });
  assert.deepEqual(slotBounds(MON, 'late'), { start: Date.UTC(2026, 0, 5, 6, 30), end: Date.UTC(2026, 0, 5, 6, 40) });
});

test('auction boundary: left-closed right-open', () => {
  const open = at(MON, 9, 25);
  assert.deepEqual(monitorWindow(open - 1, null), { date: MON, active: null, next: open });
  assert.deepEqual(monitorWindow(open, null), { date: MON, active: 'auction', next: open });
  assert.deepEqual(monitorWindow(at(MON, 9, 29, 59), null), { date: MON, active: 'auction', next: at(MON, 9, 29, 59) });
  assert.deepEqual(monitorWindow(at(MON, 9, 30), null), { date: MON, active: null, next: at(MON, 10, 0) });
  assert.deepEqual(monitorWindow(at(MON, 8, 0), null), { date: MON, active: null, next: open });
});

test('morning, lunch break and late windows', () => {
  assert.deepEqual(monitorWindow(at(MON, 10, 0), null), { date: MON, active: 'morning', next: at(MON, 10, 0) });
  assert.deepEqual(monitorWindow(at(MON, 10, 10), null), { date: MON, active: null, next: at(MON, 13, 5) });
  assert.deepEqual(monitorWindow(at(MON, 12, 30), null), { date: MON, active: null, next: at(MON, 13, 5) });
  assert.deepEqual(monitorWindow(at(MON, 13, 5), null), { date: MON, active: 'afternoon', next: at(MON, 13, 5) });
  assert.deepEqual(monitorWindow(at(MON, 13, 15), null), { date: MON, active: null, next: at(MON, 14, 30) });
  assert.deepEqual(monitorWindow(at(MON, 14, 30), null), { date: MON, active: 'late', next: at(MON, 14, 30) });
  assert.deepEqual(monitorWindow(at(MON, 14, 40), null), { date: MON, active: null, next: null });
  assert.deepEqual(monitorWindow(at(MON, 20, 0), null), { date: MON, active: null, next: null });
});

test('cooldown, two-attempt limit and terminal phases', () => {
  const running = day(MON, [att('morning', 1, at(MON, 10, 0, 30), 'running')]);
  assert.deepEqual(monitorWindow(at(MON, 10, 1), running), { date: MON, active: null, next: at(MON, 10, 2) });
  assert.deepEqual(monitorWindow(at(MON, 10, 2), running), { date: MON, active: 'morning', next: at(MON, 10, 2) });

  const retry = day(MON, [att('morning', 1, at(MON, 10, 3), 'retry')]);
  assert.deepEqual(monitorWindow(at(MON, 10, 4), retry), { date: MON, active: null, next: at(MON, 10, 4, 30) });

  const cut = day(MON, [att('morning', 1, at(MON, 10, 8, 30), 'running')]);
  assert.deepEqual(monitorWindow(at(MON, 10, 8, 31), cut), { date: MON, active: null, next: at(MON, 13, 5) });

  assert.deepEqual(monitorWindow(at(MON, 10, 5), day(MON, [att('morning', 2, at(MON, 10, 0), 'retry')])), {
    date: MON,
    active: null,
    next: at(MON, 13, 5),
  });
  assert.deepEqual(monitorWindow(at(MON, 10, 5), day(MON, [att('morning', 1, at(MON, 10, 0), 'saved')])), {
    date: MON,
    active: null,
    next: at(MON, 13, 5),
  });
  assert.deepEqual(monitorWindow(at(MON, 10, 5), day(MON, [att('morning', 1, at(MON, 10, 0), 'failed')])), {
    date: MON,
    active: null,
    next: at(MON, 13, 5),
  });
});

test('restart: interrupted running waits cooldown, no late catch-up', () => {
  const running = day(MON, [att('auction', 1, at(MON, 9, 26), 'running')]);
  assert.deepEqual(monitorWindow(at(MON, 9, 26, 30), running), { date: MON, active: null, next: at(MON, 9, 27, 30) });
  assert.deepEqual(monitorWindow(at(MON, 9, 27, 30), running), { date: MON, active: 'auction', next: at(MON, 9, 27, 30) });

  const lateRun = day(MON, [att('auction', 1, at(MON, 9, 28, 31), 'running')]);
  assert.deepEqual(monitorWindow(at(MON, 9, 29), lateRun), { date: MON, active: null, next: at(MON, 10, 0) });

  const exhausted = day(MON, [att('auction', 2, at(MON, 9, 26), 'running')]);
  assert.deepEqual(monitorWindow(at(MON, 9, 29), exhausted), { date: MON, active: null, next: at(MON, 10, 0) });
});

test('weekend has no window', () => {
  assert.deepEqual(monitorWindow(at('2026-01-03', 9, 26), null), { date: '2026-01-03', active: null, next: null });
  assert.deepEqual(monitorWindow(at('2026-01-04', 10, 5), null), { date: '2026-01-04', active: null, next: null });
  assert.deepEqual(monitorWindow(at(MON, 9, 26), null), { date: MON, active: 'auction', next: at(MON, 9, 26) });
});

test('rollback, future timestamps, blocked and previous day', () => {
  const now = at(MON, 9, 26);
  assert.deepEqual(monitorWindow(now, day('2026-01-06')), { date: MON, active: null, next: null });
  assert.deepEqual(monitorWindow(now, day(MON, [att('auction', 1, now + 1, 'running')])), { date: MON, active: null, next: null });
  assert.deepEqual(monitorWindow(now, day(MON, [], true)), { date: MON, active: null, next: null });
  assert.deepEqual(
    monitorWindow(at(MON, 10, 5), day(MON, [att('morning', 1, at(MON, 10, 5) + 5, 'saved')])),
    { date: MON, active: null, next: null },
  );
  const prev = day('2026-01-04', [att('auction', 2, at('2026-01-04', 9, 26), 'failed')], true);
  assert.deepEqual(monitorWindow(now, prev), { date: MON, active: 'auction', next: now });
});
