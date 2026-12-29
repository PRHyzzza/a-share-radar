import type {CycleDay} from './brief-cycle.ts';
import type {ThemeReview} from './theme-life.ts';

export const areas = {market: '市场状态', style: '风格偏好', themes: '主线候选', rotation: '轮动变化', risk: '风险与反例', events: '个股事件'};
export const stockCode = /^\d{6}\.(SH|SZ|BJ)$/;
export interface EventReview {
  originalId: string;
  originalCaptured: number;
  code: string;
  cutoff: number;
  coverage: string[];
}
export type Area = keyof typeof areas;
export interface Evidence {
  id: string;
  area: Area;
  label: string;
  value: string;
  detail: string;
  source: string;
  triggered?: boolean;
  url?: string;
}
export interface Watch {
  label: string;
  a: string;
  b: string;
  sign: number;
  evidence: string;
}
export interface CloseSnapshot {
  id: string;
  date: string;
  captured: number;
  rules: string;
  evidence: Evidence[];
  warnings: string[];
  watches: Watch[];
  // Absent on the original close-v1 snapshots. Never recompute these on read.
  cycle?: CycleDay[];
  styleGaps?: {short: number | null; medium: number | null}[];
  themes?: ThemeReview;
  events?: EventReview;
}
export const callNames = {continue:'延续', break:'未延续', skip:'不判断'};
export type StyleCall = keyof typeof callNames;
export interface Finding {
  area: Area;
  text: string;
  refs: string[];
  calls?: Record<string, StyleCall>;
}
export interface Report {
  id: string;
  snapshotId: string;
  date: string;
  generated: number;
  model: string;
  prompt: string;
  findings: Finding[];
}
export interface CheckResult {
  snapshotId: string;
  date: string;
  checked: number;
  results: {gap: number | null; met: boolean | null}[];
}
export interface BriefView {
  snapshot: CloseSnapshot;
  reports: Report[];
  check?: CheckResult;
}
export interface BriefIndex {
  models: string[];
  history: {id: string; date: string; captured: number; stock?: string}[];
  autoClose?: AutoCloseStatus;
  monitor?: import('./monitor.ts').MonitorStatus;
}
export interface CloseAttempt {
  date: string;
  attempts: number;
  updated: number;
  phase: 'running' | 'retry' | 'saved' | 'manual' | 'skipped' | 'failed';
}
export interface AutoCloseStatus {
  enabled: boolean;
  available: boolean;
  running: boolean;
  next: number | null;
  limit: number;
  last: (CloseAttempt & {used:number; note:string; snapshotId?:string}) | null;
}
