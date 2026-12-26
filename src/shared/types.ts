export type SourceKey = 'demo' | 'csv' | 'fuyao' | 'tencent' | 'industry';
export type Span = 5 | 10 | 20;
export type ModalKind = 'help' | 'detail' | 'source';
export type SortKey = 'name' | 'q' | 'prev' | 'x' | 'y' | 'distance';

/**
 * Aligned daily closes. Each price array matches `dates` index by index;
 * `null` marks a missing quote and is never filled or interpolated.
 */
export interface MarketData {
  dates: string[];
  prices: Record<string, (number | null)[]>;
  /**
   * Optional dynamic sector pool (code -> display name). Codes keep the
   * two-letter lowercase prefix, e.g. `ti881101`. When present it replaces
   * the built-in `sectors` table for align/snapshot/trajectory.
   */
  sectorNames?: Record<string, string>;
  calendarVerified?: boolean;
  expectedDate?: string;
}

/** Unaligned input keyed by code, then date. Omit dates with no quote. */
export type RawSeries = Record<string, Record<string, number>>;

export interface Point {
  x: number;
  y: number;
  q: number;
}

export interface RotationRow extends Point {
  name: string;
  code: string;
  prev: Point;
  moved: boolean;
  distance: number;
  /** Most recent date the sector entered its current quadrant (inclusive). */
  entered: string;
  /** Consecutive computed trading days in the current quadrant ending at t. */
  streak: number;
  /** Completed returns to the comparison-day quadrant within the interval. */
  roundTrips: number;
  /** Quadrant switches within the interval; missing days break the count. */
  switches: number;
}

/** A sector left out of the snapshot because a required quote is missing. */
export interface MissingSymbol {
  code: string;
  name: string;
  /** Required trading dates without a quote (for the sector or benchmark). */
  dates: string[];
}

export interface Snapshot {
  date: string;
  earlier: string;
  base: string;
  span: number;
  rows: RotationRow[];
  current: number[];
  past: number[];
  movers: RotationRow[];
  /** Sectors excluded from the comparison; current/past counts use rows only. */
  missing: MissingSymbol[];
}

export interface IndexStats {
  close: number;
  change: number | null;
  bias: number | null;
  trend: (number | null)[];
  average: (number | null)[];
}

/** One computed day of an industry's quadrant trajectory. */
export interface TrailPoint extends Point {
  date: string;
}

export interface Trajectory {
  code: string;
  name: string;
  /** Daily points aligned with `data.dates[0..t]`; null when a quote is missing. */
  points: (TrailPoint | null)[];
  /** Latest entry date into the current quadrant; null when t is not computable. */
  entered: string | null;
  /** Consecutive trading days in the current quadrant ending at t; 0 if not computable. */
  streak: number;
}

export interface BoardLevel {
  level: number;
  count: number | null;
  rate: number | null;
}

export interface BoardStats {
  date: string;
  timestamp: number;
  sealed: number;
  opened: number;
  touched: number;
  sealRate: number | null;
  levels: BoardLevel[];
  highest: number | null;
}

export interface BreadthStats {
  total: number;
  up: number;
  down: number;
  flat: number;
  median: number;
  turnover: number | null;
  bins: number[];
}

export interface MarketSnapshot extends BreadthStats {
  date: string;
  timestamp: number;
  universe: number;
  /** Earliest ready time among all snapshot pages (ms). */
  earliestTimestamp?: number;
  /** Latest ready time among all snapshot pages (ms). */
  latestTimestamp?: number;
  /** False when the trading calendar was unavailable and the snapshot date is unverified. */
  calendarVerified?: boolean;
}

/** Raw snapshot row passed only to the server-side callback, never to the browser. */
export interface SnapshotRow {
  thscode: string;
  price_change_ratio_pct?: number | null;
  volume?: number | null;
  turnover?: number | null;
  [key: string]: unknown;
}

export interface SentimentPayload {
  board: BoardStats | null;
  market: MarketSnapshot | null;
  warnings: string[];
}

export interface HistoryPayload {
  days: BoardStats[];
  /** Expected completed-session dates for this history window, ascending. */
  dates?: string[];
  /** Sessions in `dates` that were not loaded (for example 3002 not ready). */
  missing?: string[];
  /** Explanation when some history sessions are missing. */
  warnings?: string[];
}
