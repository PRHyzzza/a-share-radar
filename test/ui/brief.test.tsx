import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {BriefPage} from '../../src/pages/BriefPage.tsx';
import {IndustryMembers} from '../../src/components/rotation/IndustryMembers.tsx';
import type {BriefView, Report} from '../../src/shared/brief.ts';

afterEach(() => vi.unstubAllGlobals());
const id = 'a'.repeat(32), date = '2026-12-25', captured = Date.parse(date+'T15:05:00+08:00');
const data: BriefView = {snapshot:{id,date,captured,rules:'test',warnings:['当日行情不完整'],
  evidence:[{id:'S1',area:'style',label:'对比样本',value:'红利占优',detail:'短期强弱',source:'测试日线'}],
  watches:[{a:'a',b:'b',label:'红利延续',sign:1,evidence:'S1'}]},reports:[]};
const report: Report = {id:'one', date,generated:captured,model:'deepseek-flash',prompt:'v1',snapshotId:id,
  findings:[{area:'style',text:'红利表现更强。',refs:['S1']}]};

it('opens local records without market or model calls; generates on demand and keeps the previous report on failure', async () => {
  const urls:string[] = [];
  vi.stubGlobal('fetch',vi.fn(async (path:string, init:RequestInit) => {
    urls.push(path);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({'X-Market-Action':'sync'});
    if (path.endsWith('/index')) return Response.json({models:[report.model],history:[{id,date,captured}]});
    if (path.includes('/view?')) return Response.json(data);
    if (path.endsWith('again=0')) return Response.json({...data,reports:[report]});
    if (path.endsWith('again=1')) return Response.json({error:'模型超时。'},{status:502});
    if (path.includes('/check?') && urls.length === 5) return Response.json({error:'下一交易日尚未收盘。'},{status:409});
    if (path.includes('/check?')) return Response.json({...data,reports:[report],check:{
      snapshotId:id,date:'2026-12-28',checked:captured+300000000,results:[{gap:null,met:null}]}});
    throw Error('unexpected');
  }));
  render(<BriefPage/>);
  await screen.findByText('红利占优');
  expect(urls).toEqual(['/api/brief/index','/api/brief/view?id='+id]);
  fireEvent.click(screen.getByRole('button',{name:'生成 AI 研判'}));
  expect((await screen.findByRole('link',{name:'查看证据 S1'})).getAttribute('href')).toBe('#e-S1');
  expect(document.getElementById('e-S1')?.textContent).toContain('短期强弱');
  fireEvent.click(screen.getByRole('button',{name:'重新生成并保留旧版'}));
  expect((await screen.findByRole('alert')).textContent).toContain('模型超时');
  expect(screen.getByText('红利表现更强。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'核验下一交易日'}));
  expect((await screen.findByText('下一交易日尚未收盘。')).closest('aside')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'核验下一交易日'}));
  expect(await screen.findByText('数据不足')).toBeTruthy();
  expect(urls).toHaveLength(6);
});

it('first visit waits for an explicit sync and never silently invokes a model',async () => {
  const fetcher=vi.fn(async (url:string) => {
    if (url.endsWith('/index')) return Response.json({models:['deepseek-flash'],history:[]});
    if (url.endsWith('/snapshot')) return Response.json(data);
    throw Error('unexpected');
  });
  vi.stubGlobal('fetch',fetcher);
  render(<BriefPage/>);
  await screen.findByText(/先看收盘数据/);
  expect(fetcher).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'同步收盘快照'}));
  await screen.findByText('红利占优');
  expect(fetcher.mock.calls.map(([url])=>url)).toEqual(['/api/brief/index','/api/brief/snapshot','/api/brief/index']);
});

it('historical industry details use only an explicitly requested archive and no live pools',async () => {
  const fetcher=vi.fn(async () => Response.json(null));
  vi.stubGlobal('fetch',fetcher);
  render(<IndustryMembers historical code="ti123456" closeDate={date}/>);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'查看本机当日存档'}));
  await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('本机没有'));
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith('/api/industry/archive?date='+date+'&code=ti123456',expect.anything());
});
