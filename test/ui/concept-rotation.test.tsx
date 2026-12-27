import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ConceptPicker} from '../../src/components/ConceptPicker.tsx';
import {createDemo} from '../../src/shared/demo.ts';
import type {MarketData} from '../../src/shared/types.ts';
import type {SectorRef} from '../../src/shared/radar.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

const storeKey = 'jianwei.radar.concepts.1';
const sourceOf: Record<string, string> = {ti881101: 'sh512690', ti881102: 'sh515030'};
const nameOf: Record<string, string> = {ti881101: '白酒概念', ti881102: '新能源汽车概念'};

const favorites = (items: [string, string][]): SectorRef[] =>
  items.map(([code, name]) => ({code, name, kind: 'cn_concept'}));

function save(items: [string, string][]) {
  localStorage.setItem(storeKey, JSON.stringify(favorites(items)));
}

function market(codes: string[]): MarketData {
  const {dates, prices} = createDemo();
  const last = dates.length - 1;
  const outPrices: Record<string, (number | null)[]> = {sh000300: [...prices.sh000300]};
  const sectorNames: Record<string, string> = {};
  const turnovers: Record<string, (number | null)[]> = {};
  for (const code of codes) {
    outPrices[code] = [...prices[sourceOf[code] ?? 'sh512690']];
    sectorNames[code] = nameOf[code] ?? code;
    turnovers[code] = dates.map((_, i) => i >= last - 4 ? 2e8 : 1e8);
  }
  return {dates, prices: outPrices, sectorNames, turnovers};
}

function tail(data: MarketData, count: number): MarketData {
  const cut = (series: Record<string, (number | null)[]>) =>
    Object.fromEntries(Object.entries(series).map(([code, values]) => [code, values.slice(-count)]));
  return {...data, dates: data.dates.slice(-count), prices: cut(data.prices),
    turnovers: data.turnovers && cut(data.turnovers)};
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return {promise, resolve};
}

const trigger = () => screen.getByRole('button', {name: /自选轮动象限/});

describe('concept rotation quadrant', () => {
  it('loads saved favorites on demand with the CSI 300 benchmark, spans, history and detail', async () => {
    save([['ti881101', '白酒概念'], ['ti881102', '新能源汽车概念']]);
    const data = market(['ti881101', 'ti881102']);
    const calls: [string, RequestInit | undefined][] = [];
    const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return Response.json(data);
    });
    vi.stubGlobal('fetch', fetcher);
    const view = render(<ConceptPicker onSelect={vi.fn()} onLoad={vi.fn()}/>);

    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('自选概念独立轮动象限')).toBeNull();
    fireEvent.click(trigger());
    await screen.findByLabelText('选择交易日');
    await waitFor(() => expect(view.container.querySelector('#chart svg')).not.toBeNull());

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = calls[0];
    expect(url).toBe('/api/radar/rotation?codes=ti881101,ti881102');
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('X-Market-Action')).toBe('sync');
    expect(url).not.toContain('date=');

    const section = screen.getByLabelText('自选概念独立轮动象限');
    expect(section.textContent).toContain('沪深300');
    expect(section.textContent).toContain('数据截至 ' + data.dates.at(-1));
    expect(view.container.querySelector('#chart svg')).not.toBeNull();
    expect(view.container.querySelector('#chart svg')?.getAttribute('aria-label')).toContain('沪深300');
    expect(view.container.querySelector('#chart [data-code="ti881101"]')).not.toBeNull();
    expect(view.container.querySelector('#chart [data-code="ti881102"]')).not.toBeNull();

    const spans = screen.getByRole('group', {name: '对比周期'});
    fireEvent.click(within(spans).getByRole('button', {name: '对比 10 日前'}));
    expect(within(spans).getByRole('button', {name: '对比 10 日前'}).getAttribute('aria-pressed')).toBe('true');
    expect(section.textContent).toContain('对比 10 日前 · 数据截至');
    expect(section.textContent).toContain('交易日历未核验');

    fireEvent.click(view.container.querySelector('#chart .sector[data-code="ti881101"]')!);
    const detail = screen.getByRole('region', {name: '自选概念详情'});
    expect(detail.getAttribute('data-code')).toBe('ti881101');
    expect(detail.textContent).toContain('白酒概念');
    expect(detail.textContent).toContain('相对强度偏离');
    expect(detail.textContent).toContain('相对动量');
    expect(detail.textContent).toContain('连续天数');
    expect(detail.textContent).toMatch(/\d+ 个交易日/);
    expect(detail.textContent).toContain('近 5 日成交额变化');
    expect(detail.textContent).toContain('+100.00%');
    expect(detail.textContent).toContain('2.00 亿');
    expect(detail.textContent).toContain('量价信号');

    const summary = screen.getByLabelText('按象限筛选自选概念');
    const lead = within(summary).getByRole('button', {name: /领先/});
    fireEvent.click(lead);
    expect(lead.getAttribute('aria-pressed')).toBe('true');

    const select = screen.getByLabelText('选择交易日') as HTMLSelectElement;
    expect([...select.options].map(option => option.value)).toContain('100');
    expect([...select.options].some(option => Number(option.value) < 40)).toBe(false);
    fireEvent.change(select, {target: {value: '100'}});
    await waitFor(() => expect(section.textContent).toContain(data.dates[100]));
    expect((screen.getByLabelText('自选概念详情') as HTMLElement).textContent).toContain('+0.00%');
    expect(fetcher).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', {name: '收起'}));
    expect(screen.queryByLabelText('自选概念独立轮动象限')).toBeNull();
  });

  it('never requests the live endpoint or offers rotation for example favorites', () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    render(<ConceptPicker examples={favorites([['ti886001', '人工智能']])}
      onSelect={vi.fn()} onLoad={vi.fn()}/>);
    fireEvent.click(screen.getByText(/搜索全部概念/));
    fireEvent.click(screen.getByLabelText('加入自选人工智能'));
    expect(screen.queryByRole('button', {name: /自选轮动象限/})).toBeNull();
    expect(screen.queryByLabelText('自选概念独立轮动象限')).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('reports server failures, short samples and wrong codes, and retries the same request', async () => {
    save([['ti881101', '白酒概念']]);
    let mode: 'error' | 'short' | 'wrong' | 'ok' = 'error';
    const fetcher = vi.fn(async (_url: string) => {
      if (mode === 'error') return Response.json({error: '自选概念日线暂不可用。'}, {status: 502});
      if (mode === 'short') return Response.json(tail(market(['ti881101']), 40));
      if (mode === 'wrong') return Response.json(market(['ti999999']));
      return Response.json(market(['ti881101']));
    });
    vi.stubGlobal('fetch', fetcher);
    const view = render(<ConceptPicker onSelect={vi.fn()} onLoad={vi.fn()}/>);
    fireEvent.click(trigger());

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('自选概念日线暂不可用。');
    expect(view.container.querySelector('#chart')).toBeNull();

    mode = 'short';
    fireEvent.click(within(alert).getByRole('button', {name: '重试'}));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('样本不足'));
    expect(view.container.querySelector('#chart')).toBeNull();

    mode = 'wrong';
    fireEvent.click(screen.getByRole('button', {name: '重试'}));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('代码与自选不符'));
    expect(view.container.querySelector('#chart')).toBeNull();

    mode = 'ok';
    fireEvent.click(screen.getByRole('button', {name: '重试'}));
    await screen.findByLabelText('选择交易日');
    await waitFor(() => expect(view.container.querySelector('#chart svg')).not.toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls.every(([url]) => url === '/api/radar/rotation?codes=ti881101')).toBe(true);
  });

  it('handles null quotes and turnover, and reports shortage when no concept is comparable', async () => {
    save([['ti881101', '白酒概念'], ['ti881102', '新能源汽车概念']]);
    const data = market(['ti881101', 'ti881102']);
    const last = data.dates.length - 1;
    data.prices.ti881102[last] = null;
    data.prices.ti881101[100] = null;
    data.prices.ti881102[100] = null;
    const amounts = data.turnovers as Record<string, (number | null)[]>;
    amounts.ti881101 = amounts.ti881101.map(() => null);
    const fetcher = vi.fn(async () => Response.json(data));
    vi.stubGlobal('fetch', fetcher);
    const view = render(<ConceptPicker onSelect={vi.fn()} onLoad={vi.fn()}/>);
    fireEvent.click(trigger());
    await screen.findByLabelText('选择交易日');
    await waitFor(() => expect(view.container.querySelector('#chart svg')).not.toBeNull());

    const warning = screen.getByText(/1 个自选概念因缺少收盘价未参与比较/);
    expect(warning.textContent).toContain('新能源汽车概念');
    expect(view.container.querySelector('#chart [data-code="ti881101"]')).not.toBeNull();
    expect(view.container.querySelector('#chart [data-code="ti881102"]')).toBeNull();

    fireEvent.click(view.container.querySelector('#chart .sector[data-code="ti881101"]')!);
    const detail = screen.getByRole('region', {name: '自选概念详情'});
    expect(detail.textContent).toContain('当日成交额—');
    expect(detail.textContent).toContain('近 5 日成交额变化—');
    expect(detail.textContent).toContain('量价信号—');

    fireEvent.change(screen.getByLabelText('选择交易日'), {target: {value: '100'}});
    await waitFor(() => expect(screen.getByText(/所选日期样本不足/)).toBeTruthy());
    expect(view.container.querySelector('#chart')).toBeNull();
  });

  it('aborts and ignores an older request when favorites change while open', async () => {
    save([['ti881101', '白酒概念'], ['ti881102', '新能源汽车概念']]);
    const first = deferred<Response>();
    const second = deferred<Response>();
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      signals.push(init?.signal);
      return url === '/api/radar/rotation?codes=ti881101,ti881102' ? first.promise : second.promise;
    });
    vi.stubGlobal('fetch', fetcher);
    const view = render(<ConceptPicker onSelect={vi.fn()} onLoad={vi.fn()}/>);
    fireEvent.click(trigger());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('status').textContent).toContain('正在获取自选概念日线');

    fireEvent.click(screen.getByLabelText('移除白酒概念'));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    expect(fetcher.mock.calls[1][0]).toBe('/api/radar/rotation?codes=ti881102');
    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);

    await act(async () => {
      first.resolve(Response.json(market(['ti881101', 'ti881102'])));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(view.container.querySelector('#chart')).toBeNull();
    expect(screen.getByRole('status').textContent).toContain('正在获取自选概念日线');

    await act(async () => {
      second.resolve(Response.json(market(['ti881102'])));
    });
    await screen.findByLabelText('选择交易日');
    await waitFor(() => expect(view.container.querySelector('#chart [data-code="ti881102"]')).not.toBeNull());
    expect(view.container.querySelector('#chart [data-code="ti881101"]')).toBeNull();
  });

  it('aborts an in-flight request when closed and loads again on reopen', async () => {
    save([['ti881101', '白酒概念']]);
    const pending = deferred<Response>();
    let signal: AbortSignal | null | undefined;
    const fetcher = vi.fn((_url: string, init?: RequestInit) => {
      if (signal) return Promise.resolve(Response.json(market(['ti881101'])));
      signal = init?.signal;
      return pending.promise;
    });
    vi.stubGlobal('fetch', fetcher);
    render(<ConceptPicker onSelect={vi.fn()} onLoad={vi.fn()}/>);
    fireEvent.click(trigger());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(signal?.aborted).toBe(false);

    fireEvent.click(trigger());
    expect(screen.queryByLabelText('自选概念独立轮动象限')).toBeNull();
    expect(signal?.aborted).toBe(true);
    await act(async () => {
      pending.resolve(Response.json(market(['ti881101'])));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.queryByLabelText('自选概念独立轮动象限')).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);

    fireEvent.click(trigger());
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
    await screen.findByLabelText('选择交易日');
  });
});
