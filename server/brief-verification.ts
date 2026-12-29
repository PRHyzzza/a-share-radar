import type {CheckResult, CloseSnapshot, Report} from '../src/shared/brief.ts';
import type {Sample} from '../src/shared/verification.ts';
import type {StyleData} from '../src/shared/style-data.ts';
import {side, spread} from '../src/shared/style-math.ts';
import {validDate} from '../src/shared/rotation.ts';
import {closeTime} from './close-store.ts';

export class CheckUnavailable extends Error {}
const auction = (date: string) => Date.parse(date + 'T09:15:00+08:00');

export function nextCheck(snapshot: CloseSnapshot, check: CheckResult | null, data: StyleData, now: number): CheckResult {
  const at = data.dates.indexOf(snapshot.date), next = at + 1, date = data.dates[next];
  if (at < 0) throw new CheckUnavailable('原交易日已超出日线窗口，无法确认下一交易日。');
  if (!date || !validDate(date) || date <= snapshot.date || closeTime(date) > now)
    throw new CheckUnavailable('下一交易日尚未收盘或日线未就绪。');
  if (!Number.isSafeInteger(snapshot.captured) || snapshot.captured < closeTime(snapshot.date) ||
      snapshot.captured >= auction(date))
    throw new CheckUnavailable('快照保存时下一交易日已进入竞价，跳过事后验证。');
  if (check && (check.date !== date || check.snapshotId !== snapshot.id || check.checked > now))
    throw new CheckUnavailable('已存核验日与交易日历不一致，保留原记录。');
  const results = snapshot.watches.map(({a, b, sign}, i) => {
    if (check?.results[i]?.met != null) return check.results[i];
    const gap = spread(data, a, b, next, 5);
    return {gap, met: gap === null ? null : side(gap) === sign};
  });
  return {snapshotId:snapshot.id, date, checked:now, results};
}

export function originals(snapshots: CloseSnapshot[], now: number) {
  const days = new Map<string, CloseSnapshot>();
  for (const snap of snapshots) {
    if (snap.events || !validDate(snap.date) || !Number.isSafeInteger(snap.captured) ||
        snap.captured < closeTime(snap.date) || snap.captured > now || !snap.watches.length) continue;
    const first = days.get(snap.date);
    if (!first || snap.captured < first.captured || (snap.captured === first.captured && snap.id < first.id))
      days.set(snap.date, snap);
  }
  return [...days.values()].sort((a,b) => b.date.localeCompare(a.date));
}

// The next session comes from the stored calendar-based check, never from the next available snapshot.
export function samplesFor(snap: CloseSnapshot, reports: Report[], check: CheckResult | null, now: number): Sample[] {
  const next = check && check.snapshotId === snap.id && validDate(check.date) && check.date > snap.date &&
    Number.isSafeInteger(check.checked) && check.checked >= closeTime(check.date) && check.checked <= now &&
    snap.captured < auction(check.date) ? check.date : null;
  const first = new Map<string, Report>();
  for (const r of reports) {
    if (r.snapshotId !== snap.id || r.date !== snap.date || r.prompt !== 'close-brief-v5' ||
        !Number.isSafeInteger(r.generated) || r.generated < snap.captured || r.generated > now) continue;
    const prev = first.get(r.model);
    if (!prev || r.generated < prev.generated || (r.generated === prev.generated && r.id < prev.id))
      first.set(r.model, r);
  }
  return snap.watches.map(({evidence, label, sign}, i) => {
    const result = next ? check?.results[i] : null;
    const actual = result && result.met != null && Number.isFinite(result.gap) &&
      (side(result.gap) === sign) === result.met ? result.met : null;
    const calls: Sample['calls'] = [];
    for (const [model, report] of first) {
      const call = report.findings.find(f => f.area === 'style')?.calls?.[evidence];
      if (call) calls.push({model, reportId:report.id, call:next && report.generated >= auction(next) ? 'late' : call});
    }
    return {date:snap.date, id:snap.id, label, next, actual, calls};
  });
}
