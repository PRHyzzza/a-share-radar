export type SourceKey = 'demo' | 'csv' | 'fuyao' | 'tencent';
export type Span = 5 | 10 | 20;
export type ModalKind = 'help' | 'detail' | 'source';
export type SortKey = 'name' | 'q' | 'prev' | 'x' | 'y' | 'distance';

/** Aligned daily closes. Each price array matches `dates` index by index. */
export interface MarketData {
  dates: string[];
  prices: Record<string, number[]>;
}

/** Unaligned input keyed by code, then date. */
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
}

export interface IndexStats {
  close: number;
  change: number;
  bias: number | null;
  trend: number[];
  average: (number | null)[];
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
}

export interface SentimentPayload {
  board: BoardStats | null;
  market: MarketSnapshot | null;
  warnings: string[];
}

export interface HistoryPayload {
  days: BoardStats[];
}
