import {mkdir, readFile, rename, writeFile, readdir, unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {shDate} from './providers.ts';
import {temperatureScore} from '../src/shared/sentiment-stats.ts';
import type {BoardStats, SentimentPayload, HistoryPayload} from '../src/shared/types.ts';
import type {IndustryDetail} from '../src/shared/industry.ts';
import type {FeedbackPayload} from '../src/shared/feedback.ts';
import type {RadarPayload} from '../src/shared/radar.ts';

export const closeTime = (date: string) => Date.parse(date + 'T15:00:00+08:00');

const atClose = (ms: number, date: string, now: number) =>
  Number.isSafeInteger(ms) && ms >= closeTime(date) && ms <= now && shDate(ms) === date;

export function closedRadar(data: RadarPayload | null | undefined, date: string, now: number): data is RadarPayload {
  return data?.date === date && data.dailyDate === date && data.ready?.length === 3 &&
    (data.earliestPool === undefined || atClose(data.earliestPool,date,now)) &&
    data.ready.every(ms => atClose(ms, date, now));
}

export function closedMembers(data: IndustryDetail | null | undefined, date: string, code: string, now: number): data is IndustryDetail {
  return data?.verified === true && data.date === date && (!data.code || data.code === code) &&
    [data.earliestTimestamp ?? data.timestamp, data.timestamp, data.latestTimestamp ?? data.timestamp]
      .every(ms => atClose(ms, date, now));
}

// A provider clock can run a fraction of a second ahead of this machine.
// Wait for that instant instead of admitting a future timestamp or moving the cut-off.
export async function readyTime(stamps: (number | undefined)[]) {
  const latest = Math.max(...stamps.filter((n): n is number => Number.isSafeInteger(n)));
  const wait = latest - Date.now();
  if (wait > 0 && wait <= 1000) await delay(wait + 1);
  return Date.now();
}

// Only validated internal keys. Keep files outside the static site and out of version control.
export function localFiles(root = join(import.meta.dirname, '..', '.jianwei')) {
  function path(key: string) {
    if (!/^[a-z0-9-]{1,160}$/.test(key)) throw Error('本地记录编号无效。');
    return join(root, key + '.json');
  }
  return {
    async keys() {
      try { return (await readdir(root)).filter(k => k.endsWith('.json')).map(k => k.slice(0, -5)); }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e; }
    },
    async read<T>(key: string): Promise<T | null> {
      try { return JSON.parse(await readFile(path(key), 'utf8')); }
      catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null; throw e; }
    },
    async save(key: string, value: unknown) {
      await mkdir(root, {recursive: true, mode: 0o700});
      const target = path(key);
      const tmp = target + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(tmp, JSON.stringify(value), {mode: 0o600, flag: 'wx'});
        await rename(tmp, target);
      } finally { await unlink(tmp).catch(() => {}); }
    }
  };
}
export type Store = ReturnType<typeof localFiles>;

export function archive(files: Store) {
  return {
    async board(date: string, row: BoardStats, now?: number) {
      now ??= await readyTime([row.timestamp]);
      if (row.date !== date || !Number.isSafeInteger(row.timestamp) || row.timestamp < closeTime(date) || row.timestamp > now)
        throw Error('历史涨停统计日期或收盘时点不符。');
      if (date < shDate(now)) await files.save('board-' + date, row).catch(() => {});
      return row;
    },
    async radar(data: RadarPayload, now?: number) {
      const cutoff = now ?? await readyTime(data.ready ?? []);
      if (closedRadar(data, shDate(cutoff), cutoff))
        await files.save('radar-' + data.date, data).catch(() => data.warnings.push('主线归档失败。'));
      return data;
    },
    async breadth(data: SentimentPayload, now?: number) {
      const {market, board} = data;
      if (!market?.calendarVerified || !board || board.date !== market.date) return data;
      const earliest = Math.min(board.timestamp, market.earliestTimestamp ?? market.timestamp);
      now ??= await readyTime([board.timestamp, market.timestamp, market.latestTimestamp]);
      if (!Number.isFinite(earliest) || earliest < closeTime(board.date) ||
          Math.max(board.timestamp, market.timestamp, market.latestTimestamp ?? market.timestamp) > now) return data;
      // A pre-open snapshot may contain another session. Avoid overwriting an earlier close.
      if (shDate(market.timestamp) !== market.date) return data;
      const score = temperatureScore(board, market);
      if (score === null) return data;
      try { await files.save('breadth-' + board.date, {date: board.date, market, board, score}); }
      catch { data.warnings.push('当日广度未能保存到本地。'); }
      return data;
    },
    async history(data: HistoryPayload) {
      const temperatures: Record<string, number> = {};
      for (const day of data.days) {
        const saved = await files.read<{date: string; score: number | null}>('breadth-' + day.date).catch(() => null);
        if (saved?.date === day.date && saved.score != null && Number.isFinite(saved.score))
          temperatures[day.date] = saved.score;
      }
      return {...data, temperatures};
    },
    async members(code: string, data: IndustryDetail, now?: number) {
      now ??= await readyTime([data.timestamp, data.latestTimestamp]);
      if (closedMembers(data, shDate(now), code, now))
        await files.save('members-' + data.date + '-' + code, data).catch(() => {});
      return data;
    },
    async auction(data: FeedbackPayload, now?: number) {
      now ??= await readyTime([data.timestamp]);
      const key = 'auction-' + data.date;
      if (shDate(now) === data.date) {
        if (data.timestamp >= closeTime(data.date) && data.timestamp <= now && data.sealed)
          await files.save('feedback-' + data.date, data).catch(() => data.warnings.push('昨日反馈归档失败。'));
        const rows = data.sealed?.filter(s => s.auction !== null).map(s => [s.code, s.auction]);
        if (rows?.length) await files.save(key, {date: data.date, previous: data.previous, rows})
          .catch(() => data.warnings.push('竞价归档失败。'));
        return data;
      }
      const saved = await files.read<{date: string; previous: string; rows: [string, number][]}>(key).catch(() => null);
      if (!saved || saved.date !== data.date || saved.previous !== data.previous || !data.sealed) return data;
      const values = new Map(saved.rows);
      return {...data, sealed: data.sealed.map(s => ({...s, auction: values.get(s.code) ?? null})),
        warnings: [...data.warnings.filter(w => !w.includes('不显示历史竞价')), '竞价仅使用该交易日已保存的终态样本。']};
    }
  };
}
