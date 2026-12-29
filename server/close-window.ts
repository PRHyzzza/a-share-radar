import {shDate} from './providers.ts';
import {closeTime} from './close-store.ts';
import type {CloseAttempt} from '../src/shared/brief.ts';

export const maxAttempts = 3;

const MIN = 60_000;
const OPEN = 5 * MIN;
const END = (8 * 60 + 55) * MIN;
const WAIT = 10 * MIN;

export function closeWindow(now: number, last: CloseAttempt | null): { date: string; due: boolean; next: number | null } {
  const date = shDate(now);
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  if (weekday === 0 || weekday === 6 || (last && last.date !== date && (last.date > date || last.updated > now))) {
    return { date, due: false, next: null };
  }
  const base = closeTime(date);
  const open = base + OPEN;
  const end = base + END;
  let floor = open;
  if (last && last.date === date) {
    if ((last.phase !== 'running' && last.phase !== 'retry') || last.attempts >= maxAttempts) {
      return { date, due: false, next: null };
    }
    floor = Math.max(open, last.updated + WAIT);
  }
  if (now >= end) return { date, due: false, next: null };
  if (now >= floor) return { date, due: true, next: now };
  return { date, due: false, next: floor < end ? floor : null };
}
