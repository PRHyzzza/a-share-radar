import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {RadarPage} from '../../src/pages/RadarPage.tsx';
import {demoRadar, demoMetrics} from '../../src/lib/radar-demo.ts';
import {RotationPage} from '../../src/pages/RotationPage.tsx';
import {createDemo} from '../../src/shared/demo.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

it('opens the linked sector on its requested cached day without fetching current members', async () => {
  const {dates, prices} = createDemo();
  const day = dates.at(-2)!;
  const data = {dates, prices: {sh000300: prices.sh000300, ti881101: prices.sh512690}, sectorNames: {ti881101: '目标行业'}};
  localStorage.setItem('jianwei.local.daily.2.industry', JSON.stringify({key: 'industry', data}));
  history.replaceState(null, '', '/index.html?industry=ti881101&date=' + day);
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  render(<RotationPage/>);
  expect((await screen.findByRole('dialog')).textContent).toContain('目标行业');
  expect(screen.getByLabelText('选择交易日').textContent).toContain(day);
  expect((screen.getByLabelText('选择交易日') as HTMLSelectElement).value).toBe(String(dates.length - 2));
  expect(fetcher).not.toHaveBeenCalled();
});

it('after initial failure, explicit demo stays offline including concept search and drilldown', async () => {
  const fetcher = vi.fn(async () => Response.json({error: '服务不可用'}, {status: 502}));
  vi.stubGlobal('fetch', fetcher);
  render(<RadarPage/>);
  fireEvent.click(await screen.findByText('查看示例'));
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockClear();
  fireEvent.click(screen.getByRole('button', {name: '概念板块'}));
  fireEvent.click(screen.getByText(/搜索全部概念/));
  fireEvent.change(screen.getByLabelText('搜索概念目录'), {target: {value: '人工智能'}});
  fireEvent.click(screen.getByLabelText('加入自选人工智能'));
  fireEvent.click(screen.getByTitle('查看 人工智能 详情'));
  const dialog = within(screen.getByRole('dialog'));
  expect(dialog.getByText(/涨停 · 4/)).toBeTruthy();
  expect(dialog.getByText(/炸板 · 2/)).toBeTruthy();
  expect(dialog.getByText(/3 板 × 1/)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
  expect(localStorage.getItem('jianwei.radar.concepts.1')).toBeNull();
});

it('syncs quotes by active category, rejects other dates and isolates live concept favorites', async () => {
  const calls: string[] = [];
  let first = true;
  const fetcher = vi.fn(async (path: string) => {
    calls.push(path);
    if (path === '/api/radar') return Response.json(demoRadar);
    if (path === '/api/radar/concepts') return Response.json([{code: 'ti886001', name: '目录专属', kind: 'cn_concept'}]);
    const codes = new URL(path, 'http://localhost/').searchParams.get('codes')!.split(',');
    const bad = first;
    first = false;
    return Response.json(codes.map(code => ({...demoMetrics[code], code, date: bad ? '2026-12-24' : demoRadar.date})));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<RadarPage/>);
  await screen.findByText(/板块日线日期或代码不符/);
  expect(calls.length).toBe(2);
  fireEvent.click(screen.getByText('重试日线'));
  await screen.findByText(/已载入 6\/6/);
  fireEvent.click(screen.getByRole('button', {name: '概念板块'}));
  await screen.findByText(/已载入 5\/5/);
  expect(calls).not.toContain('/api/radar/concepts');
  fireEvent.click(screen.getByText(/搜索全部概念/));
  fireEvent.click(await screen.findByLabelText('加入自选目录专属'));
  expect(localStorage.getItem('jianwei.radar.concepts.1')).toContain('ti886001');
  fireEvent.click(screen.getByText('加载自选日线'));
  await waitFor(() => expect(calls.at(-1)).toContain('ti886001'));
  fireEvent.click(screen.getByLabelText('移除目录专属'));
  expect(localStorage.getItem('jianwei.radar.concepts.1')).toBe('[]');
});
