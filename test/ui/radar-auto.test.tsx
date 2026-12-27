import {StrictMode} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import {RadarPage} from '../../src/pages/RadarPage.tsx';
import {demoMetrics, demoRadar} from '../../src/lib/radar-demo.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('syncs once on mount under StrictMode without showing demo numbers', async () => {
  const fetcher = vi.fn((_path: string, _init?: RequestInit) => new Promise<Response>(() => {}));
  vi.stubGlobal('fetch', fetcher);
  render(<StrictMode><RadarPage/></StrictMode>);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
  const [path, init] = fetcher.mock.calls[0];
  expect(path).toBe('/api/radar');
  expect(init?.method).toBe('POST');
  expect(new Headers(init?.headers).get('X-Market-Action')).toBe('sync');
  const text = document.body.textContent ?? '';
  expect(text).not.toContain(demoRadar.date);
  expect(text).not.toContain(demoRadar.rows[0].name);
  expect(screen.queryByLabelText('个股池概览')).toBeNull();
  expect(text).not.toMatch(/模拟数据|示例数据|涨停个股|炸板个股/);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('retries after load failure, then keeps old board when refresh fails', async () => {
  let fail = true;
  const fetcher = vi.fn(async (path: string, _init?: RequestInit) => {
    if (path === '/api/radar') {
      return fail ? Response.json({error: '同步失败，请稍后重试。'}, {status: 500})
        : Response.json(structuredClone(demoRadar));
    }
    if (!path.startsWith('/api/radar/metrics')) return Response.json({error: '未预期请求'}, {status: 404});
    const codes = new URL(path, 'http://localhost/').searchParams.get('codes')?.split(',') ?? [];
    const metrics = structuredClone(demoMetrics);
    return Response.json(codes.map(code => metrics[code]));
  });
  vi.stubGlobal('fetch', fetcher);
  render(<RadarPage/>);
  const firstAlert = await screen.findByRole('alert');
  expect(firstAlert.textContent).toContain('同步失败，请稍后重试。');
  expect(screen.getByRole('button', {name: '重试'})).toBeTruthy();
  expect(screen.getByRole('button', {name: '查看示例'})).toBeTruthy();
  expect(screen.queryByText(demoRadar.rows[0].name)).toBeNull();
  fail = false;
  fireEvent.click(screen.getByRole('button', {name: '重试'}));
  expect((await screen.findAllByText(demoRadar.rows[0].name)).length).toBeGreaterThan(0);
  await waitFor(() => expect(fetcher.mock.calls.some(([p]) => String(p).startsWith('/api/radar/metrics'))).toBe(true));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  const metricsCall = fetcher.mock.calls.find(([p]) => String(p).startsWith('/api/radar/metrics'))!;
  expect(metricsCall[1]?.method).toBe('POST');
  expect(new Headers(metricsCall[1]?.headers).get('X-Market-Action')).toBe('sync');
  fail = true;
  fireEvent.click(screen.getByRole('button', {name: '刷新行情'}));
  const refreshAlert = await screen.findByRole('alert');
  expect(refreshAlert.textContent).toContain('同步失败，请稍后重试。');
  expect(screen.getAllByText(demoRadar.rows[0].name).length).toBeGreaterThan(0);
});
