import { shDate } from './providers.ts';
import type { MonitorSlot, MonitorMode, MonitorAttempt } from '../src/shared/monitor.ts';

export type SlotAttempt = Pick<MonitorAttempt,'slot'|'attempts'|'updated'|'phase'>;
export const cooldown = 90_000;
const WINDOWS: { slot: MonitorSlot; start: number; end: number }[] = [
  { slot: 'auction', start: 9 * 60 + 25, end: 9 * 60 + 30 },
  { slot: 'morning', start: 10 * 60, end: 10 * 60 + 10 },
  { slot: 'afternoon', start: 13 * 60 + 5, end: 13 * 60 + 15 },
  { slot: 'late', start: 14 * 60 + 30, end: 14 * 60 + 40 },
];

export function slotBounds(date: string, slot: MonitorSlot): { start: number; end: number } {
  const w = WINDOWS.find((x) => x.slot === slot);
  if (!w) throw new Error(`unknown slot: ${slot}`);
  const base = Date.parse(date+'T00:00:00+08:00');
  return { start: base + w.start * 60_000, end: base + w.end * 60_000 };
}

export function monitorWindow(
  now: number,
  day: { date: string; blocked: boolean; attempts: SlotAttempt[] } | null,
  enabled:Record<MonitorMode,boolean> = {auction:true,intraday:true},
): { date: string; active: MonitorSlot | null; next: number | null } {
  const date = shDate(now);
  const none: { date: string; active: MonitorSlot | null; next: number | null } = {
    date,
    active: null,
    next: null,
  };
  if (day && day.attempts.some((a) => a.updated > now)) return none;
  if (day && day.date > date) return none;
  if (day && day.date === date && day.blocked) return none;
  const wd = new Date(date+'T00:00:00Z').getUTCDay();
  if (wd === 0 || wd === 6) return none;

  const attempts = day && day.date === date ? day.attempts : [];
  for (const {slot} of WINDOWS) {
    if (!enabled[slot === 'auction' ? 'auction' : 'intraday']) continue;
    const {start,end} = slotBounds(date, slot);
    const entry = attempts.find(a => a.slot === slot);
    if (entry && (entry.phase === 'saved' || entry.phase === 'failed' || entry.attempts >= 2)) continue;
    const next = Math.max(start, now, entry ? entry.updated + cooldown : 0);
    if (next < end) return {date, active:next === now ? slot : null, next};
  }
  return none;
}
