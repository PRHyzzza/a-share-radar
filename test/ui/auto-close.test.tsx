import {afterEach,expect,it,vi} from 'vitest';
import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {BriefPage} from '../../src/pages/BriefPage.tsx';
import type {AutoCloseStatus} from '../../src/shared/brief.ts';

afterEach(()=>vi.unstubAllGlobals());

const date='2026-12-28',id='a'.repeat(32),captured=Date.parse(date+'T15:05:00+08:00');
const initial:AutoCloseStatus={enabled:false,available:true,running:false,limit:120,next:null,last:null};

it('本机关联开关只在明确点击后提交，刷新状态可查看自动快照，不调用模型或手动同步',async()=>{
  const urls:string[]=[];
  let enabled=false;
  vi.stubGlobal('fetch',vi.fn(async(path:string, options:RequestInit)=>{
    urls.push(path);
    expect(options.method).toBe('POST');
    expect(options.headers).toEqual({'X-Market-Action':'sync'});
    if (path.endsWith('/index')) return Response.json({models:[],history:enabled ? [{id,date,captured}] : [],
      autoClose:enabled?{...initial,enabled,last:{date,attempts:1,used:56,phase:'saved',updated:captured,
        note:'已保存收盘快照。',snapshotId:id}}:initial});
    if (path.endsWith('/auto?enabled=1') || path.endsWith('/auto?enabled=0')) {
      enabled=path.endsWith('1');
      return Response.json({...initial,enabled,next:enabled?captured:null});
    }
    if (path.endsWith('/view?id='+id)) return Response.json({snapshot:{date,captured,id,watches:[],warnings:[],evidence:[]},reports:[]});
    throw Error('unexpected request');
  }));
  render(<BriefPage/>);
  fireEvent.click(await screen.findByText('自动收盘归档'));
  expect(screen.getByText(/每日最多 120/)).toBeTruthy();
  expect(urls).toEqual(['/api/brief/index']);
  fireEvent.click(screen.getByRole('button',{name:'开启自动归档'}));
  await screen.findByText('已开启 · 今日 15:05');
  fireEvent.click(screen.getByRole('button',{name:'刷新归档状态'}));
  await screen.findByText(/计入 56 次请求/);
  await screen.findByText(/交易日 2026-12-28/);
  expect(screen.queryByText(/先看收盘数据/)).toBeNull();
  expect(screen.getByRole('button',{name:'查看归档快照'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'关闭自动归档'}));
  await waitFor(()=>expect(screen.getByText('已关闭')).toBeTruthy());
  expect(urls).toEqual(['/api/brief/index','/api/brief/auto?enabled=1','/api/brief/index',
    '/api/brief/view?id='+id,'/api/brief/auto?enabled=0']);
});

it('无密钥提示，禁止启用',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({models:[],history:[],autoClose:{...initial,available:false}})));
  render(<BriefPage/>);
  fireEvent.click(await screen.findByText('自动收盘归档'));
  expect(screen.getByText(/请先在本机配置同花顺/)).toBeTruthy();
  expect((screen.getByRole('button',{name:'开启自动归档'}) as HTMLButtonElement).disabled).toBe(true);
});
