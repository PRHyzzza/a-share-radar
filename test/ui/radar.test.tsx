import {afterEach, it, expect, vi} from 'vitest';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {createDemo} from '../../src/shared/demo.ts';
import {demoPools} from '../../src/shared/limit-pools.ts';
import {RotationPage} from '../../src/pages/RotationPage.tsx';
import {LimitPools} from '../../src/components/sentiment/LimitPools.tsx';
import {TrendChart} from '../../src/components/sentiment/TrendChart.tsx';

afterEach(() => { vi.unstubAllGlobals(); });

it('loads index members only for the latest date, then restores the cached index view', async () => {
  const {dates, prices} = createDemo();
  const date = dates.at(-1)!;
  const quotes = {dates, prices: {sh000300:prices.sh000300, ti881101:prices.sh512690}, sectorNames:{ti881101:'示例行业'}};
  const fetcher = vi.fn(async (url: string) => {
    if (url === '/api/industry') return Response.json(quotes);
    if (url === '/api/industry/detail?code=ti881101') return Response.json({
      date, verified:true, timestamp:Date.parse(date), total:1, up:1, median:10, concentration:1,
      members:[{code:'600001.SH',name:'示例科技',change:10,turnover:1e8}]
    });
    if (url === '/api/sentiment/pools?kind=up&date=' + date) return Response.json(demoPools(date).up);
    throw Error('Unexpected request');
  });
  vi.stubGlobal('fetch',fetcher);
  const page = render(<RotationPage/>);
  fireEvent.click(page.getByRole('button',{name:'同花顺行业指数'}));
  await waitFor(() => expect(page.container.querySelector('#total')?.textContent).toContain('1 个行业指数'));
  expect(fetcher).toHaveBeenCalledTimes(1);
  const click = (selector:string) => fireEvent.click(page.container.querySelector(selector)!);
  click('#chart .sector[data-code="ti881101"]');
  await waitFor(() => expect(page.container.querySelector('.members em')?.textContent).toBe('涨停'));
  click('#dismiss');
  click('#previous');
  click('#chart .sector[data-code="ti881101"]');
  expect(page.container.querySelector('.members')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(3);
  page.unmount();
  const cached = render(<RotationPage/>);
  expect(cached.container.querySelector('#total')?.textContent).toContain('1 个行业指数');
  expect(cached.container.querySelector('.universe')?.textContent).toContain('本地缓存');
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('restores a legacy ETF cache after using the demo without requesting quotes', () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  localStorage.setItem('jianwei.local.daily.1', JSON.stringify({key: 'csv', data: createDemo()}));
  const view = render(<RotationPage/>);
  const feed = () => view.container.querySelector('#feedName')?.textContent;
  expect(feed()).toContain('本地 CSV');
  expect(view.container.querySelector('.data-warning')?.textContent).toContain('交易日历未核验');
  fireEvent.click(view.container.querySelector('#source')!);
  fireEvent.click(view.container.querySelector('[data-source="demo"]')!);
  expect(feed()).toContain('示例数据');
  fireEvent.click(view.getByRole('button', {name: '恢复 ETF 缓存'}));
  expect(feed()).toContain('本地 CSV');
  expect(fetcher).not.toHaveBeenCalled();
});

it('keeps plot nodes during hover and opens a round trip with daily history', () => {
  const {container} = render(<RotationPage/>);
  const first = container.querySelector('#chart .sector')!;
  fireEvent.pointerMove(first,{pointerType:'mouse',clientX:55,clientY:70});
  expect(first.isConnected).toBe(true);
  fireEvent.click(container.querySelector('#trackRoundTrips')!);
  fireEvent.click(container.querySelector('#movers .mover[data-code="sh515030"]')!);
  expect(container.querySelector('#modalTitle')?.textContent).toContain('新能源汽车');
  expect(container.querySelectorAll('#content [data-date]')).toHaveLength(21);
  expect([...container.querySelectorAll('#content [data-date]')].slice(-3).map(el => el.getAttribute('data-q')))
    .toEqual(['2', '3', '2']);
});

it('never fetches demo pools and rejects data returned for a different trading day', async () => {
  const date = '2026-12-08';
  const fetcher = vi.fn(async () => Response.json(demoPools('2026-12-07').up));
  vi.stubGlobal('fetch',fetcher);
  const view = render(<LimitPools date={date} demo/>);
  fireEvent.click(view.container.querySelector('.lp-toggle')!);
  for (const name of ['炸板','跌停','涨停']) {
    fireEvent.click(view.getByRole('tab',{name}));
    expect(view.container.querySelector('.lp-table')).not.toBeNull();
  }
  expect(fetcher).not.toHaveBeenCalled();
  view.rerender(<LimitPools date={date} demo={false}/>);
  await waitFor(() => expect(view.getByRole('alert').textContent).toContain('格式异常'));
  expect(view.container.querySelector('.lp-table')).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('shows missing break counts as a dash and keeps valid zero and positive counts', async () => {
  const date = '2026-12-25';
  const pools = demoPools(date);
  const counts = [null, 0, 2];
  const items = counts.map((open_times, i) => ({...pools.break.items[i], open_times}));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('kind=break')
    ? {...pools.break, total: items.length, items} : pools.up)));
  const view = render(<LimitPools date={date} demo={false}/>);
  fireEvent.click(view.container.querySelector('.lp-toggle')!);
  fireEvent.click(view.getByRole('tab', {name: '炸板'}));
  const table = await view.findByRole('table', {name: date + ' 炸板个股'});
  expect([...table.querySelectorAll('tbody tr')].map(row => row.children[3].textContent))
    .toEqual(['—', '0 次', '2 次']);
});

it('breaks trend lines at an unavailable trading day',()=>{
  const days = ['2026-12-04','2026-12-08'].map(date=>({date,sealed:1,opened:1,sealRate:.5}));
  const view = render(<TrendChart days={days} mode="rate" missing={['2026-12-07']} selected={0}
    historyNote="等待补取" pending={false} onSelect={vi.fn()} onMode={vi.fn()} onLoadHistory={vi.fn()}/>);
  expect(view.container.querySelector('#trend svg path:last-child')?.getAttribute('d')?.match(/M/g)).toHaveLength(2);
  expect(view.getByRole('button',{name:'重试补取缺失交易日'})).toBeDefined();
});
