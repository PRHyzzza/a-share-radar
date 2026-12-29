import type {LimitUpStock, LimitBreakStock} from './limit-pools.ts';

export type SectorKind = 'industry' | 'cn_concept';
export interface SectorRef {
  code: string; // ti + six digits
  name: string;
  kind: SectorKind;
}
export interface SectorRow extends SectorRef {
  up: string[]; // thscodes to look up in payload.up
  broken: string[];
  peak: number | null;
  sealRate: number | null; // fraction
  delta: number | null; // up count vs previous session
}
export interface RadarPayload {
  ready?: number[];
  earliestPool?: number;
  date: string;
  dailyDate?: string | null;
  previous: string | null;
  up: LimitUpStock[];
  broken: LimitBreakStock[];
  rows: SectorRow[];
  unmatched: Record<SectorKind, number>; // current stocks missing a mapping
  warnings: string[];
}
export interface RadarMetric {
  code: string;
  date: string;
  excess: number | null; // percentage points
  quadrant: string | null;
  amountChange: number | null; // percent
}
