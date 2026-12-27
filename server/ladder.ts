import {fuyaoData, shDate} from './providers.ts';
import type {GetJson} from './providers.ts';
import {ladderTiers, orderedLadder, standardLadderDate} from '../src/shared/ladder.ts';
import type {LadderDay, LadderPayload, LadderStock, LadderTier} from '../src/shared/ladder.ts';

export type {LadderPayload} from '../src/shared/ladder.ts';

const PATH = 'a-share/special-data/limit-up-ladder';
const KIND = '连板天梯';

function fail(detail: string): Error {
  return Error('同花顺' + KIND + detail);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

/**
 * Validate the 30-day window metadata. board_caps are only display suggestions
 * from upstream and are deliberately ignored so no stock rows are truncated.
 */
function parseWindow(raw: unknown): Set<string> {
  if (!isRecord(raw)) throw fail('响应格式异常。');
  const {length, date_list: dateList} = raw;
  if (!isInt(length) || length < 0) throw fail('响应格式异常。');
  if (!Array.isArray(dateList)) throw fail('窗口日期格式异常。');

  const dates = new Set<string>();
  for (const rawDate of dateList) {
    const date = standardLadderDate(rawDate);
    if (!date) throw fail('窗口日期无效。');
    if (dates.has(date)) throw fail('窗口日期重复。');
    dates.add(date);
  }
  if (dates.size > length) throw fail('窗口日期数量与长度不一致。');
  return dates;
}

function parseStock(raw: unknown, tier: LadderTier, seen: Set<string>): LadderStock {
  if (!isRecord(raw)) throw fail('个股数据格式异常。');
  const {thscode, name, board_num: boardNum, seal_nextday: next} = raw;
  if (typeof thscode !== 'string' || !thscode.trim()) throw fail('个股缺少代码。');
  if (seen.has(thscode)) throw fail('个股代码重复。');
  if (typeof name !== 'string' || !name.trim()) throw fail('个股缺少名称。');

  // level is the actual board count from board_num, not the display bucket index.
  if (!isInt(boardNum) || boardNum < 2) throw fail('个股连板数无效。');
  if (tier.max === null) {
    if (boardNum < tier.min) throw fail('个股连板数与分档不一致。');
  } else if (boardNum !== tier.min) {
    throw fail('个股连板数与分档不一致。');
  }
  if (next !== true && next !== false && next !== null) throw fail('次日封板状态无效。');
  return {code: thscode, name, level: boardNum, next};
}

function parseDay(raw: unknown, windowDates: Set<string>, seenDates: Set<string>): LadderDay {
  if (!isRecord(raw)) throw fail('交易日数据格式异常。');
  const date = standardLadderDate(raw.date);
  if (!date) throw fail('交易日日期无效。');
  if (seenDates.has(date)) throw fail('交易日日期重复。');
  if (!windowDates.has(date)) throw fail('日期不在30日窗口内。');
  seenDates.add(date);

  const boards = raw.boards;
  if (!isRecord(boards)) throw fail('连板分档格式异常。');

  const stocks: LadderStock[] = [];
  const seenCodes = new Set<string>();
  for (const tier of ladderTiers) {
    // An omitted bucket is treated as an empty board; a present non-array is malformed.
    if (!Object.hasOwn(boards, tier.key)) continue;
    const rows = boards[tier.key];
    if (!Array.isArray(rows)) throw fail('连板分档格式异常。');
    for (const row of rows) {
      const stock = parseStock(row, tier, seenCodes);
      seenCodes.add(stock.code);
      stocks.push(stock);
    }
  }
  return {date, stocks};
}

/** Validate and normalize the official ladder response into the shared contract. */
export function parseLadder(data: unknown): LadderPayload {
  if (!isRecord(data)) throw fail('响应格式异常。');
  const {timestamp, window: windowMeta, item} = data;
  if (!isInt(timestamp) || timestamp <= 0) throw fail('响应格式异常。');
  const windowDates = parseWindow(windowMeta);
  if (!Array.isArray(item)) throw fail('响应格式异常。');

  const seenDates = new Set<string>();
  const days = item.map(row => parseDay(row, windowDates, seenDates));
  if (days.length !== windowDates.size) throw fail('交易日数据不完整。');
  if (days.some(day => day.date > shDate(timestamp))) throw fail('交易日晚于数据就绪日期。');
  return orderedLadder(timestamp, days);
}

/**
 * Load the official last-30-trading-day consecutive limit-up ladder in one request.
 * Only documented fields are kept; missing or malformed values fail instead of
 * being replaced with zero or an empty board.
 */
export async function loadLadder(key: string, get?: GetJson): Promise<LadderPayload> {
  const signal = AbortSignal.timeout(25000);
  const data = await fuyaoData(key, PATH, {}, KIND, signal, get);
  return parseLadder(data);
}
