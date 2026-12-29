import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, within} from '@testing-library/react';
import {BriefPage} from '../../src/pages/BriefPage.tsx';
import type {Sample} from '../../src/shared/verification.ts';

afterEach(()=>vi.unstubAllGlobals());

const id='a'.repeat(32), date='2026-12-25', next='2026-12-28';
const sample: Sample = {id,date,next,label:'红利',actual:false,calls:[
  {model:'甲',reportId:'old',call:'break'},{model:'乙',reportId:'b',call:'continue'}]};
const click = async (name:string) => fireEvent.click(await screen.findByRole('button',{name}));

it('只读打开，按模型交集重算，回查原快照，刷新失败保留分布',async()=>{
  const urls:string[]=[];
  const stat={span:5,valid:1,pending:2,missing:1,min:0,p25:0,median:0,p75:0,max:0,positive:0,negative:0,flat:1};
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    urls.push(url);
    if (url.endsWith('/index')) return Response.json({history:[],models:[]});
    if (url.endsWith('/history')) return Response.json({samples:[sample,{...sample,label:'成长',calls:sample.calls.slice(0,1)}],
      study:{start:date,end:next,stats:[stat],events:[],skipped:1}});
    if (url.endsWith('/study')) return Response.json({error:'交易日历未核实。'},{status:502});
    if (url.endsWith('/view?id='+id)) return Response.json({snapshot:{id,date,captured:1,watches:[],warnings:[],evidence:[]},
      reports:['new','old'].map(key=>({id:key,generated:1,model:'甲',findings:[{area:'style',text:'报告 '+key,refs:[]}]}))});
    throw Error('unexpected');
  }));
  render(<BriefPage/>);
  await screen.findByText(/先看收盘数据/);
  await click('历史验证与模型比较');
  await screen.findByText('50.0%');
  expect(screen.getByRole('table',{name:'超额收益分布'}).textContent).toContain('0.00');
  const scores=screen.getByRole('table',{name:'共同样本统计'});
  expect(within(scores).getByText('甲').parentElement?.textContent).toContain('100.0% (1/1)');
  fireEvent.click(screen.getByRole('checkbox',{name:'乙'}));
  expect(within(scores).getByText('甲').parentElement?.textContent).toContain('100.0% (2/2)');
  expect(within(scores).queryByText('乙')).toBeNull();
  expect(urls).toEqual(['/api/brief/index','/api/brief/history']);
  await click('更新 ETF 统计');
  expect((await screen.findByRole('alert')).textContent).toContain('交易日历未核实');
  expect(screen.getByRole('table',{name:'超额收益分布'})).toBeTruthy();
  fireEvent.click(screen.getByText(/逐条核对/));
  fireEvent.click(screen.getAllByRole('button',{name:'未延续'})[0]);
  await screen.findByText(/交易日 2026-12-25/);
  expect(screen.getByText('报告 old')).toBeTruthy();
  expect(screen.queryByText('报告 new')).toBeNull();
  expect(urls.at(-1)).toBe('/api/brief/view?id='+id);
});

it('补验须显式点击，旧档没有模型判断时不显示虚构胜率',async()=>{
  const urls:string[]=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    urls.push(url);
    if (url.endsWith('/index')) return Response.json({history:[],models:[]});
    if (url.endsWith('/history')) return Response.json({samples:[{...sample,calls:[],actual:null}],study:null});
    if (url.endsWith('/verify')) return Response.json({samples:[{...sample,calls:[]}],study:null});
    throw Error('unexpected');
  }));
  render(<BriefPage/>);
  await screen.findByText(/先看收盘数据/);
  await click('历史验证与模型比较');
  await screen.findByText(/暂无结构化判断/);
  expect(screen.queryByRole('table',{name:'共同样本统计'})).toBeNull();
  await click('补验历史风格');
  await screen.findByText(/已有 1 条风格结果/);
  expect(screen.getByText('100.0%')).toBeTruthy();
  expect(urls).toEqual(['/api/brief/index','/api/brief/history','/api/brief/verify']);
});
