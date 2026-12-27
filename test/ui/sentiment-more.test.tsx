import {useState} from 'react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {Distribution} from '../../src/components/sentiment/Distribution.tsx';
import {Gauge} from '../../src/components/sentiment/Gauge.tsx';
import {TrendChart} from '../../src/components/sentiment/TrendChart.tsx';
import {SentimentPage} from '../../src/pages/SentimentPage.tsx';
import type {TrendDay, TrendMode} from '../../src/lib/sentiment.ts';
import type {BoardLevel, BoardStats, MarketSnapshot} from '../../src/shared/types.ts';

afterEach(() => { vi.unstubAllGlobals(); });

const now = Date.parse('2026-12-08T15:30:00+08:00');
const levels: BoardLevel[] = [
  {level: 1, count: 3, rate: null}, {level: 2, count: 2, rate: 0}, {level: 3, count: null, rate: null},
  {level: 4, count: null, rate: null}, {level: 5, count: 1, rate: .5}
];
const board: BoardStats = {
  date: '2026-12-08', timestamp: now, sealed: 6, opened: 4, touched: 10, sealRate: .6, highest: 7, levels
};
const market: MarketSnapshot = {
  date: '2026-12-08', timestamp: now, up: 2, down: 1, flat: 1, total: 4, universe: 4, median: .5,
  turnover: 1234, bins: [0, 0, 0, 0, 1, 0, 0, 0, 0], turnoverCoverage: {valid: 4, total: 5}
};
const day = (date: string, over: Partial<TrendDay> = {}): TrendDay => ({
  date, sealed: 6, opened: 4, sealRate: .6, highest: 5,
  levels: [
    {level: 1, count: 3, rate: null}, {level: 2, count: 2, rate: .4}, {level: 3, count: 1, rate: .5},
    {level: 4, count: 1, rate: .6}, {level: 5, count: 1, rate: .7}
  ],
  ...over
});

function HistoryChart({temperatures}: {temperatures?: Record<string, number>}) {
  const [mode, setMode] = useState<TrendMode>('count');
  const [selected, setSelected] = useState(0);
  const days = [
    day('2026-12-04'),
    day('2026-12-05', {highest: null, levels: [
      {level: 1, count: 2, rate: null}, {level: 2, count: 1, rate: .5}, {level: 3, count: null, rate: null},
      {level: 4, count: null, rate: null}, {level: 5, count: null, rate: null}
    ]}),
    day('2026-12-07', {highest: 7, levels: [
      {level: 1, count: 4, rate: null}, {level: 2, count: 3, rate: .6}, {level: 3, count: 2, rate: .7},
      {level: 4, count: 1, rate: .8}, {level: 5, count: 1, rate: .9}
    ]})
  ];
  return <TrendChart days={days} missing={['2026-12-06']} temperatures={temperatures} mode={mode}
    selected={selected} historyNote="等待补取" pending={false}
    onSelect={setSelected} onMode={setMode} onLoadHistory={() => {}} />;
}

describe('Sentiment details', () => {
  it('breaks the temperature score into weighted contribution points only when scored', () => {
    const view = render(<Gauge state={{board, market, warnings: []}} />);
    expect(view.container.querySelector('#composition [data-part="up"]')?.textContent).toBe('贡献 30 分');
    expect(view.container.querySelector('#composition [data-part="seal"]')?.textContent).toBe('贡献 24 分');
    view.unmount();

    const blocked = render(<Gauge state={{board: {...board, date: '2026-12-07'}, market, warnings: []}} />);
    expect(blocked.container.querySelector('#composition [data-part]')).toBeNull();
    expect(blocked.container.querySelector('#scoreNote')?.textContent).toContain('日期不同');
  });

  it('shows valid turnover coverage among traded snapshot stocks', () => {
    const view = render(<Distribution market={market} />);
    const coverage = view.container.querySelector('#turnoverCoverage');
    expect(coverage?.textContent).toContain('4 / 5');
    expect(coverage?.textContent).toContain('80.0%');
  });

  it('switches trend modes for highest board, available promotion tiers and history temperature', () => {
    const view = render(<HistoryChart temperatures={{'2026-12-04': 50, '2026-12-07': 70}} />);
    const labels = [...view.container.querySelectorAll('#modes button')].map(button => button.textContent);
    expect(labels).toEqual(['涨停与炸板', '封板率', '最高板', '二板档', '三板档', '四板档', '五板以上', '历史温度']);
    expect(labels.some(label => label?.includes('五进六'))).toBe(false);
    const path = () => view.container.querySelector('#trend svg path:last-child')?.getAttribute('d') ?? '';
    const moves = () => (path().match(/M/g) ?? []).length;

    fireEvent.click(view.getByRole('button', {name: '最高板'}));
    expect(moves()).toBe(2);
    expect(view.container.querySelector('.historyLabel')?.textContent).toContain('最高板 5 板');

    fireEvent.click(view.getByRole('button', {name: '二板档'}));
    expect(moves()).toBe(2);
    fireEvent.click(view.getByRole('button', {name: '三板档'}));
    expect(moves()).toBe(2);
    fireEvent.click(view.getByRole('button', {name: '四板档'}));
    expect(moves()).toBe(2);

    fireEvent.click(view.getByRole('button', {name: '五板以上'}));
    expect(moves()).toBe(2);
    expect(view.container.querySelector('.historyLabel')?.textContent).toContain('五板以上晋级率 70.0%');

    fireEvent.click(view.getByRole('button', {name: '历史温度'}));
    expect(moves()).toBe(2);
    expect(view.container.querySelector('.historyLabel')?.textContent).toContain('历史温度 50 分');
    fireEvent.click(view.container.querySelectorAll('#trend .trendHits button')[1]);
    expect(view.container.querySelector('.historyLabel')?.textContent).toContain('历史温度 —');
  });

  it('leaves history temperature empty without data instead of using the current score', async () => {
    const historyDays = [
      {...board, date: '2026-12-04', timestamp: Date.parse('2026-12-04T15:30:00+08:00')},
      {...board, date: '2026-12-05', timestamp: Date.parse('2026-12-05T15:30:00+08:00')},
      board
    ];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/api/sentiment/history'))
        return new Response(JSON.stringify({
          days: historyDays, dates: historyDays.map(row => row.date),
          temperatures: {'2026-12-04': 61, '2026-12-08': 66}
        }), {status: 200});
      return new Response(JSON.stringify({board, market, warnings: []}), {status: 200});
    }));
    const {container} = render(<SentimentPage />);
    await waitFor(() => expect(container.querySelector('#dial svg')?.getAttribute('aria-label')).toContain('54'));
    fireEvent.click(container.querySelector('#loadHistory')!);
    await waitFor(() => expect(container.querySelectorAll('#trend .trendHits button').length).toBe(3));
    fireEvent.click(container.querySelector('#modes button[data-mode="temperature"]')!);
    const path = container.querySelector('#trend svg path:last-child')?.getAttribute('d') ?? '';
    expect((path.match(/M/g) ?? []).length).toBe(2);
    expect(container.querySelector('.historyLabel')?.textContent).toContain('历史温度 66 分');
    expect(container.querySelector('.historyLabel')?.textContent).not.toContain('54');
  });
});
