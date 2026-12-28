import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {BriefPage} from '../../src/pages/BriefPage.tsx';
import {IndustryMembers} from '../../src/components/rotation/IndustryMembers.tsx';
import type {BriefView, Report} from '../../src/shared/brief.ts';
import type {CycleDay} from '../../src/shared/brief-cycle.ts';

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

it('手动补查个股并切换版本，事件假设与原文可回查，不自动调用模型', async () => {
  const other = 'b'.repeat(32);
  const enriched:BriefView = {snapshot:{...data.snapshot, id:other, captured:captured+2000,
    events:{code:'000001.SZ',originalId:id,originalCaptured:captured,cutoff:captured+2000,coverage:['新闻 · 1 条']},
    evidence:[...data.snapshot.evidence,{id:'E1',area:'events',label:'新闻',value:'测试标题',detail:'',
      source:'测试来源',url:'https://example.org/news'}]}, reports:[]};
  const urls:string[] = [];
  vi.stubGlobal('fetch',vi.fn(async (path:string) => {
    urls.push(path);
    if (path.endsWith('/index')) return Response.json({models:[report.model],history:[{id,date,captured},{id:other,date,captured,stock:'000001.SZ'}]});
    if (path.endsWith('/view?id='+id)) return Response.json(data);
    if (path.endsWith('/events?id='+id+'&code=000001.SZ')) return Response.json(enriched);
    if (path.includes('/generate?id='+other)) return Response.json({...enriched,
      reports:[{...report,snapshotId:other,findings:[{area:'events',text:'关联待确认',refs:['E1']}]}]});
    throw Error('unexpected');
  }));
  render(<BriefPage/>);
  const button = await screen.findByRole('button',{name:'查询并另存'});
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('个股代码'),{target:{value:'000001.sz'}});
  fireEvent.click(button);
  await screen.findByText('测试标题');
  expect(urls).toHaveLength(4);
  expect(screen.getByRole('link',{name:/查看原文/}).getAttribute('href')).toBe('https://example.org/news');
  expect(screen.getByText('新闻 · 1 条')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'生成 AI 研判'}));
  expect(await screen.findByText(/AI 假设/)).toBeTruthy();
  expect(screen.getByRole('link',{name:'查看证据 E1'}).getAttribute('href')).toBe('#e-E1');
  fireEvent.click(screen.getByRole('button',{name:'返回原快照'}));
  await waitFor(()=>expect(screen.queryByText('测试标题')).toBeNull());
  expect(urls.filter(url=>url.includes('/generate'))).toHaveLength(1);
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

it('cycle navigation stays local, preserves the snapshot comparison and resets on archive change', async () => {
  const day:CycleDay = {date, phase:null, reason:'缺少指数变化', counter:null, missing:['沪深300'],
    change:null,recent:null,sealed:0,sealRate:0,highest:null,breadth:null,risks:[]};
  const earlier:CycleDay = {...day,date:'2026-12-24',phase:'启动',reason:'封板增加',counter:'上涨占比较低',missing:[]};
  const newer = {...data.snapshot,cycle:[earlier,day],
    styleGaps:[{short:1,medium:-2},{short:0,medium:1},{short:null,medium:1}],
    evidence:[...data.snapshot.evidence,{id:'D0',area:'risk',label:'红利与科技',value:'短中期分歧',detail:'分歧依据',source:'日线'}]};
  const other = 'b'.repeat(32);
  const fetcher = vi.fn(async (path:string) => {
    if (path.endsWith('/index')) return Response.json({models:[],history:[{id,date,captured},{id:other,date,captured}]});
    return Response.json({...data,snapshot:path.endsWith(id) ? newer : {...data.snapshot,id:other}});
  });
  vi.stubGlobal('fetch', fetcher);
  render(<BriefPage/>);
  await screen.findByText('缺少指数变化');
  expect(screen.getByText('封板 0 家')).toBeTruthy();
  expect(screen.getByText('封板率 0.00%')).toBeTruthy();
  expect(screen.getByText('上涨占比 —')).toBeTruthy();
  expect(screen.getByText('含持平')).toBeTruthy();
  expect(screen.getByText('缺价')).toBeTruthy();
  expect(screen.getByRole('link',{name:'分歧'}).getAttribute('href')).toBe('#e-D0');
  fireEvent.click(screen.getByRole('button',{name:'2026-12-24 启动'}));
  expect(screen.getByText(/反例 · 上涨占比较低/)).toBeTruthy();
  expect(screen.getByText('红利 +1.00')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'回到快照日'}));
  expect(screen.getByText('缺少指数变化')).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(2);
  fireEvent.change(screen.getByLabelText('历史快照'),{target:{value:other}});
  await waitFor(()=>expect(screen.queryByText('周期候选')).toBeNull());
  expect(fetcher).toHaveBeenCalledTimes(3);
});
