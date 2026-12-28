import {fireEvent, render, screen, within} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {RadarThemes} from '../../src/components/ThemeGroups.tsx';
import {BriefThemes} from '../../src/components/BriefThemes.tsx';
import {RotationPage} from '../../src/pages/RotationPage.tsx';
import {themeClusters} from '../../src/shared/theme-clusters.ts';
import {assessTheme, stockIndex, themeSample} from '../../src/shared/theme-life.ts';
import type {CloseSnapshot} from '../../src/shared/brief.ts';
import {core, date, dates, detail, quotes, radarDay} from '../fixtures/theme-days.ts';

afterEach(()=>{
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([1,2])('a local brief link syncs industry once and only offers archived members, day from end %i',async(offset)=>{
  const target = dates.at(-offset)!;
  history.replaceState(null, '', '/index.html?industry=ti991001&date=' + target);
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(location.origin + '/brief.html?from=archive');
  const fetcher = vi.fn(async () => Response.json(quotes('industry')));
  vi.stubGlobal('fetch', fetcher);
  render(<RotationPage/>);
  expect((await screen.findByRole('dialog')).textContent).toContain('电子设备');
  expect((screen.getByLabelText('选择交易日') as HTMLSelectElement).value).toBe(String(dates.length - offset));
  expect(screen.getByRole('button',{name:'查看本机当日存档'})).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith('/api/industry', expect.objectContaining({method:'POST'}));
});

it('an external referrer cannot trigger a sync for a sector link',()=>{
  history.replaceState(null, '', '/index.html?industry=ti991001&date=' + date);
  vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://example.org/brief.html');
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(<RotationPage/>);
  expect(screen.getByText(/请同步同花顺行业指数/)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('live radar shows original and merged lists, broad labels and all-group selector without network calls',()=>{
  const fetcher=vi.fn();
  vi.stubGlobal('fetch',fetcher);
  render(<RadarThemes data={radarDay(date)}/>);
  fireEvent.click(screen.getByRole('button',{name:/题材归并/}));
  expect(screen.getByText(/单列宽泛标签.*融资融券/)).toBeTruthy();
  expect(screen.getByText('涨停 · 4 只')).toBeTruthy();
  expect(screen.getByText('炸板 · 2 只')).toBeTruthy();
  expect(screen.getByText('600001.SH')).toBeTruthy();
  expect(screen.getByText(/涨停合计 7 次/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:/示例算力租赁.*3\/4/}));
  expect(screen.getByText('涨停 · 3 只')).toBeTruthy();
  expect(screen.getByText(/992002.TI/)).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox',{name:'只看多概念组'}));
  fireEvent.change(screen.getByLabelText('选择题材组'),{target:{value:'ti992005'}});
  expect(screen.getByText('涨停 · 1 只')).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('frozen track selects history, restores the latest day on switching and keeps the industry link at the snapshot date',()=>{
  const radar=radarDay(date);
  const {groups,broad}=themeClusters(radar.rows);
  const s=themeSample(radar,core,quotes('cn_concept'),detail(date,core))!;
  const today=assessTheme(s,{...s,date:dates.at(-2)!,up:1});
  const snap:CloseSnapshot={id:'test',date,captured:0,rules:'close-v3',evidence:[],watches:[],warnings:[],
    themes:{dates:dates.slice(-2),stocks:stockIndex(radar),broad,groupCount:groups.length,
      tracks:groups.slice(0,2).map(group=>({group,days:[null,today],industries:[{code:'ti991001',name:'电子设备',shared:3,
        rotation:{from:'改善',to:'领先',excess:2,amount:0,streak:3}}]}))}};
  const fetcher=vi.fn();
  vi.stubGlobal('fetch',fetcher);
  const {rerender}=render(<BriefThemes snap={snap}/>);
  const section=within(screen.getByRole('region',{name:'主线生命周期'}));
  expect(section.getByText('7 / 10 / 10')).toBeTruthy();
  expect(section.getByText('成交额 0.00%')).toBeTruthy();
  fireEvent.click(section.getByRole('button',{name:/无记录/}));
  expect(section.getByText(/未按零家处理/)).toBeTruthy();
  expect(section.getByRole('link',{name:/电子设备/}).getAttribute('href')).toBe('./index.html?industry=ti991001&date='+date);
  fireEvent.click(section.getByRole('button',{name:/先进封装.*组内/}));
  expect(section.getByRole('link',{name:'查看证据 T2'}).getAttribute('href')).toBe('#e-T2');
  expect(section.getByText(/出现首板/)).toBeTruthy();
  rerender(<BriefThemes snap={{...snap,themes:undefined}}/>);
  expect(screen.getByText(/没有可核实的收盘雷达记录/)).toBeTruthy();
  rerender(<BriefThemes snap={{...snap,themes:undefined,rules:'close-v2'}}/>);
  expect(screen.queryByText('主线生命周期')).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
