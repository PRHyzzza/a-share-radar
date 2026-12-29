export const monitorSlots = {
  auction:'09:25 竞价', morning:'10:00 早盘', afternoon:'13:05 午后', late:'14:30 尾盘'
};
export type MonitorSlot = keyof typeof monitorSlots;
export type MonitorMode = 'auction' | 'intraday';
export const monitorLimits = {auction:12, intraday:30};

interface Observation {
  previous:string;
  captured:number;
  earliest:number | null;
  latest:number | null;
  notes:string[];
}
export interface AuctionObservation extends Observation {
  kind:'auction';
  total:number;
  valid:number;
  average:number | null;
  negative:number;
  themes:{code:string;name:string;average:number | null;valid:number;total:number}[];
}
export interface MarketObservation extends Observation {
  kind:'intraday';
  up:number;
  total:number;
  median:number;
  temperature:number | null;
  sealRate:number | null;
  sealed:number | null;
  poolSealed:number | null;
  styles:(number | null)[];
  themes:{code:string;name:string;sealed:number;broken:number}[] | null;
}
export interface MonitorAttempt {
  slot:MonitorSlot;
  attempts:number;
  updated:number;
  phase:'running'|'retry'|'saved'|'failed';
  used:number;
  note:string;
  sample?:AuctionObservation | MarketObservation;
}
export interface MonitorDay {
  date:string;
  blocked:boolean;
  attempts:MonitorAttempt[];
}
export interface MonitorStatus {
  enabled:Record<MonitorMode,boolean>;
  available:boolean;
  today:string;
  next:number | null;
  running:MonitorSlot | null;
  dates:string[];
  day:MonitorDay;
}
