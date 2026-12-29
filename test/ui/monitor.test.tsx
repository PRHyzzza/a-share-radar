import {afterEach,expect,it,vi} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {BriefPage} from '../../src/pages/BriefPage.tsx';
import {BriefMonitor} from '../../src/components/BriefMonitor.tsx';
import type {MonitorStatus,MarketObservation} from '../../src/shared/monitor.ts';

afterEach(()=>vi.unstubAllGlobals());

const date='2026-12-29',previous='2026-12-28';
const initial:MonitorStatus={available:true,enabled:{auction:false,intraday:false},today:date,next:null,running:null,
  dates:[previous],day:{date,blocked:false,attempts:[]}};

it('监控开关互相独立，回看和刷新仅访问监控记录',async()=>{
  const calls:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(path:string)=>{
    calls.push(path);
    if (path.endsWith('/index')) return Response.json({history:[],models:[],monitor:initial});
    return Response.json({...initial,enabled:{auction:true,intraday:false},day:{...initial.day,date:path.endsWith(previous)?previous:date}});
  }));
  render(<BriefPage/>);
  fireEvent.click(await screen.findByText('盘前与盘中监控'));
  expect(calls).toEqual(['/api/brief/index']);
  fireEvent.click(screen.getByRole('button',{name:'开启盘前监控'}));
  await screen.findByRole('button',{name:'关闭盘前监控'});
  expect(screen.getByRole('button',{name:'开启盘中监控'})).toBeTruthy();
  fireEvent.change(screen.getByLabelText('监控日期'),{target:{value:previous}});
  await screen.findByDisplayValue(previous);
  fireEvent.click(screen.getByRole('button',{name:'刷新今日监控'}));
  await screen.findByDisplayValue('今天 · '+date);
  expect(calls).toEqual(['/api/brief/index','/api/brief/monitor?mode=auction&enabled=1',
    '/api/brief/monitor?date='+previous,'/api/brief/monitor']);
});

it('盘中比较温度、风格反转和新进前三，缺值不显示为 0',()=>{
  const at=Date.parse(date+'T10:00:05+08:00'),pm=Date.parse(date+'T13:05:10+08:00');
  const data:MarketObservation={kind:'intraday',captured:at,earliest:at,latest:at,previous,notes:[],up:0,total:50,
    temperature:0,sealed:49,poolSealed:55,sealRate:null,median:0,styles:[0,null,-2],themes:[{name:'甲',code:'ti881011',sealed:3,broken:2}]};
  const state:MonitorStatus={...initial,available:false,day:{date,blocked:false,attempts:[
    {slot:'morning',used:17,attempts:1,phase:'saved',updated:at,note:'已保存',sample:data},
    {slot:'afternoon',used:15,attempts:1,phase:'saved',updated:pm,note:'已保存',sample:{...data,captured:pm,
      earliest:pm,latest:pm,temperature:10,styles:[1,-1,3],themes:[{name:'乙',code:'ti881012',sealed:2,broken:1}]}}
  ]}};
  render(<BriefMonitor state={state} busy={false} onChange={vi.fn()}/>);
  fireEvent.click(screen.getByText('盘前与盘中监控'));
  expect(screen.getByText(/温度上升 10.*新进前三 乙.*强弱反转 大盘与小盘/)).toBeTruthy();
  expect(screen.getAllByText(/涨停统计 49.*去重涨停池 55/)).toHaveLength(2);
  expect(screen.getByText(/情绪温度升高至少 10 分/)).toBeTruthy();
  expect(screen.getByText(/红利 − 科技 0.00 个百分点.*价值 − 成长 缺数据/)).toBeTruthy();
  expect((screen.getByRole('button',{name:'开启盘中监控'}) as HTMLButtonElement).disabled).toBe(true);
});
