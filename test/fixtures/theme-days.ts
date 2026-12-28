import {demoRadar} from '../../src/lib/radar-demo.ts';
import {baseCode} from '../../src/shared/rotation.ts';
import {styleNames} from '../../src/shared/style-data.ts';
import type {RadarPayload} from '../../src/shared/radar.ts';
import type {MarketData} from '../../src/shared/types.ts';
import type {IndustryDetail} from '../../src/shared/industry.ts';
import type {ReadSource} from '../../server/brief-snapshot.ts';

export const date = demoRadar.date, at = Date.parse(date + 'T15:05:00+08:00');
export const dates = Array.from({length:70}, (_,i) => new Date(at - (69-i)*86400000))
  .filter(d=>d.getUTCDay() % 6 !== 0).map(d=>d.toISOString().slice(0,10));
export const core = 'ti992001';
const days = dates.slice(-6);
const listed = (d:string) => Date.parse(d + 'T15:01:00+08:00');

export function radarDay(d:string): RadarPayload {
  const count = [1,2,3,3,1,4][days.indexOf(d)] ?? 1;
  const rows = demoRadar.rows.map(r => {
    if (r.code === core) return {...r,name:'示例算力',up:r.up.slice(0,count),broken:d===days[3] ? r.broken : []};
    if (r.code === 'ti992002') return {...r,up:demoRadar.rows[6].up.slice(0,3),name:'示例算力租赁'};
    return r;
  });
  rows.push({...rows[6],code:'ti992098',name:'融资融券'});
  return {...demoRadar, date:d, dailyDate:d, previous:dates[dates.indexOf(d)-1],
    ready:[listed(d),listed(d),listed(d)], rows};
}

export function detail(date:string, code:string): IndustryDetail {
  const members = Array.from({length:10},(_,i)=>({code:String(i),name:'样例',change:i<7 ? 1 : -1,turnover:1}));
  return {code,date,verified:true,timestamp:listed(date),members,up:7,total:10,median:1,concentration:null,marketShare:null};
}

const series = (step:number) => dates.map((_,i)=>100+step*i);
export function quotes(kind:'industry'|'cn_concept'): MarketData {
  const rows = radarDay(date).rows.filter(r => r.kind===kind);
  return {dates,calendarVerified:true,expectedDate:date,sectorNames:Object.fromEntries(rows.map(r=>[r.code,r.name])),
    prices:{[baseCode]:series(0), ...Object.fromEntries(rows.map((r,i)=>[r.code,series(i%2 ? -0.6 : 1)]))},
    turnovers:Object.fromEntries(rows.map(r=>[r.code,series(3)]))};
}
export const fixture:ReadSource = async <T>(name:string,p?:Record<string,string>) => {
  const d=p?.date ?? date;
  const load = () => {
    if (name === 'styles') return {dates,prices:Object.fromEntries(Object.keys(styleNames).map((c,i)=>[c,series(i%2)]))};
    if (name === 'industry') return quotes('industry');
    if (name === 'close/themes') return quotes('cn_concept');
    if (name === 'radar' || name === 'saved/radar') return radarDay(d);
    if (name === 'saved/members') return detail(d,p!.code);
    if (name === 'close/board') return {date:d,timestamp:listed(d),sealed:6,opened:4,sealRate:.6,touched:10,highest:3,levels:[]};
    return null;
  };
  return load() as T;
};
