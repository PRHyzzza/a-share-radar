import {afterEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {SentimentPage} from '../../src/pages/SentimentPage.tsx';
import type {BoardStats, MarketSnapshot} from '../../src/shared/types.ts';

afterEach(() => { vi.unstubAllGlobals(); });

const now = Date.parse('2026-12-08T15:30:00+08:00');
const board: BoardStats = {
  date: '2026-12-08', timestamp: now, sealed: 6, opened: 4, touched: 10, sealRate: .6, highest: 7,
  levels: [
    {level: 1, count: 3, rate: null}, {level: 2, count: 2, rate: 0}, {level: 3, count: null, rate: null},
    {level: 4, count: null, rate: null}, {level: 5, count: 1, rate: .5}
  ]
};
const market: MarketSnapshot = {
  date: '2026-12-08', timestamp: now, up: 2, down: 1, flat: 1, total: 4, universe: 4, median: .5,
  turnover: 1234, bins: [0, 0, 0, 0, 1, 0, 0, 0, 0]
};

describe('SentimentPage', () => {
  it('offers the sample after a failed sync and renders demo charts without mixing statistics', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const {container} = render(<SentimentPage />);
    await waitFor(() => expect(container.querySelector('#waiting')?.textContent).toBe('行情同步失败'));
    const sample = container.querySelector('#sample') as HTMLButtonElement;
    expect(sample.hidden).toBe(false);
    expect(container.querySelector('#panels')?.hasAttribute('hidden')).toBe(true);

    fireEvent.click(sample);
    expect(container.querySelector('#empty')?.hasAttribute('hidden')).toBe(true);
    expect(container.querySelector('#panels')?.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#stamp')?.textContent).toBe('2026-12-08 15:00 · 示例');
    expect(container.querySelector('#feedName')?.textContent).toBe('示例数据');
    expect(container.querySelector('#dial svg')?.getAttribute('aria-label')).toContain('69');
    expect(container.querySelector('#dial svg')?.getAttribute('aria-label')).toContain('偏热');
    expect(container.querySelectorAll('#trend .trendHits button').length).toBe(10);
    expect(container.querySelector('#trend svg')?.innerHTML).toContain('<rect');
    expect(container.querySelector('#historyPrompt')?.hasAttribute('hidden')).toBe(true);

    fireEvent.click(container.querySelector('#modes button[data-mode="rate"]')!);
    expect(container.querySelector('#trend svg')?.innerHTML).toContain('<circle');
    expect(container.querySelector('#export')?.hasAttribute('disabled')).toBe(false);

    fireEvent.click(container.querySelector('#help')!);
    expect(container.querySelector('#modalTitle')?.textContent).toBe('市场情绪 · 计算口径');
  });

  it('calls the sync API on entry, recovers on refresh and loads history only on demand', async () => {
    const calls: string[] = [];
    let attempts = 0, offline = false;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (offline) throw new Error('offline');
      if (url.endsWith('/api/sentiment/history'))
        return new Response(JSON.stringify({days: [board]}), {status: 200});
      if (++attempts === 1)
        return new Response(JSON.stringify({error: '行情请求超时。'}), {status: 502});
      return new Response(JSON.stringify({board, market, warnings: []}), {status: 200});
    }));
    const {container} = render(<SentimentPage />);
    await waitFor(() => expect(container.querySelector('#waiting')?.textContent).toBe('行情同步失败'));
    expect(container.querySelector('#issue')?.textContent).toBe('行情请求超时。');
    expect(container.querySelector('#sample')?.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#panels')?.hasAttribute('hidden')).toBe(true);
    expect(calls).toEqual(['/api/sentiment']);

    fireEvent.click(container.querySelector('#refresh')!);
    await waitFor(() => expect(container.querySelector('#dial svg')?.getAttribute('aria-label')).toContain('54'));
    expect(container.querySelector('#feedName')?.textContent).toBe('同花顺');
    expect(container.querySelector('#panels')?.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#stamp')?.textContent).toBe('2026-12-08 15:30');
    expect(calls).toEqual(['/api/sentiment', '/api/sentiment']);

    fireEvent.click(container.querySelector('#loadHistory')!);
    await waitFor(() => expect(container.querySelector('#historyPrompt')?.hasAttribute('hidden')).toBe(true));
    expect(calls.at(-1)).toBe('/api/sentiment/history');
    expect(container.querySelectorAll('#trend .trendHits button').length).toBe(1);

    offline = true;
    fireEvent.click(container.querySelector('#refresh')!);
    await waitFor(() => expect(container.querySelector('#message')?.textContent).toContain('保留'));
    expect(container.querySelector('#message')?.hasAttribute('hidden')).toBe(false);
    expect(container.querySelector('#dial svg')?.getAttribute('aria-label')).toContain('54');
    expect(container.querySelector('#feedName')?.textContent).toBe('同花顺');
  });

  it('shows the resolved trading day without a ready-time clock on non-trading days', async () => {
    const friday = Date.parse('2026-12-25T15:00:00+08:00');
    const saturday = Date.parse('2026-12-26T22:04:00+08:00');
    const payload = {
      board: {...board, date: '2026-12-25', timestamp: friday},
      market: {...market, date: '2026-12-25', timestamp: saturday},
      warnings: []
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(payload), {status: 200})));
    const {container} = render(<SentimentPage />);
    await waitFor(() => expect(container.querySelector('#dial svg')?.getAttribute('aria-label')).toContain('54'));
    expect(container.querySelector('#stamp')?.textContent).toBe('2026-12-25');
    expect(container.querySelector('#message')?.textContent).toBe('');
  });
});
