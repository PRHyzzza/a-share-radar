import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {RotationPage} from '../../src/pages/RotationPage.tsx';
import {createDemo, createDemoMarket} from '../../src/shared/demo.ts';
import * as Rotation from '../../src/shared/rotation.ts';
import {isNewLeader, isPersistentLeader, visibleRows} from '../../src/lib/rows.ts';
import type {RowScope} from '../../src/lib/rows.ts';
import {codeText} from '../../src/lib/format.ts';
import type {RawSeries} from '../../src/shared/types.ts';

const STATE_KEY = 'jianwei.rotation.state.1';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe('rotation leader rules and table scopes', () => {
  it('classifies new and persistent leaders and breaks a persistent run on a missing trading day', () => {
    const days = Array.from({length: 41}, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
    const toRaw = (values: (number | null)[]) => {
      const row: Record<string, number> = {};
      values.forEach((value, i) => { if (value !== null) row[days[i]] = value; });
      return row;
    };
    const flat = (): (number | null)[] => days.map(() => 100);
    const newcomer = flat();
    newcomer[35] = 90;
    const gapped = flat();
    gapped[38] = null;
    const raw: RawSeries = {
      sh000300: toRaw(flat()),
      sh512690: toRaw(flat()),
      sh515170: toRaw(newcomer),
      sz159766: toRaw(gapped)
    };
    const aligned = Rotation.align(raw);
    const snap = Rotation.snapshot(aligned, Rotation.baseCode, 40, 5);
    const pick = (scope: RowScope) => visibleRows(snap, {
      filter: null, movedOnly: false, scope, query: '', sort: 'x', descending: true
    }).map(row => row.code);

    expect(pick('newLead')).toEqual(['sh515170']);
    expect(pick('keepLead')).toEqual(['sh512690']);
    const gappedRow = snap.rows.find(row => row.code === 'sz159766')!;
    expect(gappedRow.q).toBe(0);
    expect(gappedRow.prev.q).toBe(0);
    expect(gappedRow.streak).toBe(2);
    expect(isPersistentLeader(gappedRow, 5)).toBe(false);
    expect(snap.rows.filter(row => isNewLeader(row)).map(row => row.code)).toEqual(['sh515170']);
    expect(snap.rows.filter(row => isPersistentLeader(row, snap.span)).map(row => row.code)).toEqual(['sh512690']);
  });

  it('exposes both scopes in the table, shows their rules and applies them to CSV export', async () => {
    const data = createDemoMarket();
    const snap = Rotation.snapshot(data, Rotation.baseCode, data.dates.length - 1, 5);
    const expected = (scope: RowScope) => visibleRows(snap, {
      filter: null, movedOnly: false, scope, query: '', sort: 'x', descending: true
    });
    const newRows = expected('newLead');
    expect(newRows.length).toBeGreaterThan(0);
    const keepRows = expected('keepLead');

    const view = render(<RotationPage/>);
    fireEvent.click(view.container.querySelector('#navRows')!);
    expect(view.container.querySelector('#filterRule')?.textContent).toContain('比较日非领先');
    expect(view.container.querySelector('#filterRule')?.textContent).toContain('含中间交易日，无缺口');

    fireEvent.click(view.container.querySelector('#newLead')!);
    expect(view.container.querySelector('#newLead')?.getAttribute('aria-pressed')).toBe('true');
    expect([...view.container.querySelectorAll('#body tr[data-code]')].map(tr => tr.getAttribute('data-code')))
      .toEqual(newRows.map(row => row.code));
    expect(view.container.querySelector('#found')?.textContent).toBe('共 ' + newRows.length + ' 个行业');

    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(view.container.querySelector('#export')!);
    expect(create).toHaveBeenCalledTimes(1);
    const csv = (await (create.mock.calls[0][0] as Blob).text()).replace(/^﻿/, '').trim().split(/\r?\n/);
    expect(csv).toHaveLength(newRows.length + 1);
    newRows.forEach((row, i) => expect(csv[i + 1]).toContain(codeText(row.code)));

    fireEvent.click(view.container.querySelector('#keepLead')!);
    expect(view.container.querySelector('#keepLead')?.getAttribute('aria-pressed')).toBe('true');
    expect([...view.container.querySelectorAll('#body tr[data-code]')].map(tr => tr.getAttribute('data-code')))
      .toEqual(keepRows.map(row => row.code));
    if (keepRows.length) {
      create.mockClear();
      fireEvent.click(view.container.querySelector('#export')!);
      const keepCsv = (await (create.mock.calls[0][0] as Blob).text()).replace(/^﻿/, '').trim().split(/\r?\n/);
      expect(keepCsv).toHaveLength(keepRows.length + 1);
      keepRows.forEach((row, i) => expect(keepCsv[i + 1]).toContain(codeText(row.code)));
    }
  });
});

describe('rotation view state persistence and entry priority', () => {
  it('round-trips pool, date, benchmark, span, quadrant, board, scope and view through URL and sessionStorage', () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const pushed = vi.spyOn(History.prototype, 'pushState');

    const first = render(<RotationPage/>);
    fireEvent.click(first.container.querySelector('[data-span="10"]')!);
    fireEvent.click(first.container.querySelector('#tiles .tile[data-base="sh000001"]')!);
    fireEvent.click(first.container.querySelector('#summary button[data-q="0"]')!);
    fireEvent.click(first.container.querySelector('#trackRoundTrips')!);
    fireEvent.click(first.container.querySelector('#navRows')!);
    fireEvent.click(first.container.querySelector('#newLead')!);

    const url = location.pathname + location.search;
    const params = new URLSearchParams(location.search);
    expect(params.get('pool')).toBe('etf');
    expect(params.get('date')).toBe('2026-12-08');
    expect(params.get('base')).toBe('sh000001');
    expect(params.get('span')).toBe('10');
    expect(params.get('q')).toBe('0');
    expect(params.get('list')).toBe('roundTrips');
    expect(params.get('view')).toBe('rows');
    expect(params.get('scope')).toBe('newLead');
    first.unmount();

    // Reload from the URL alone.
    sessionStorage.clear();
    history.replaceState(null, '', url);
    const fromUrl = render(<RotationPage/>);
    expect(fromUrl.container.querySelector('#title')?.textContent).toBe('行业明细');
    expect(fromUrl.container.querySelector('[data-span="10"]')?.className).toContain('active');
    expect(fromUrl.container.querySelector('#baseName')?.textContent).toBe('上证指数');
    expect(fromUrl.container.querySelector('#summary button[data-q="0"]')?.className).toContain('active');
    expect(fromUrl.container.querySelector('#newLead')?.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(fromUrl.container.querySelector('#navChart')!);
    expect(fromUrl.container.querySelector('#trackRoundTrips')?.getAttribute('aria-selected')).toBe('true');
    expect(fetcher).not.toHaveBeenCalled();
    fromUrl.unmount();

    // Return from another page: query is gone, sessionStorage still restores state.
    localStorage.clear();
    sessionStorage.clear();
    history.replaceState(null, '', '/');
    const second = render(<RotationPage/>);
    fireEvent.click(second.container.querySelector('[data-span="20"]')!);
    fireEvent.click(second.container.querySelector('#summary button[data-q="2"]')!);
    fireEvent.click(second.container.querySelector('#trackStreak')!);
    fireEvent.click(second.container.querySelector('#previous')!);
    const day = second.container.querySelector('#dateText')?.textContent;
    second.unmount();
    history.replaceState(null, '', '/');
    const back = render(<RotationPage/>);
    expect(back.container.querySelector('#title')?.textContent).toBe('行业轮动象限图');
    expect(back.container.querySelector('#dateText')?.textContent).toBe(day);
    expect(back.container.querySelector('[data-span="20"]')?.className).toContain('active');
    expect(back.container.querySelector('#summary button[data-q="2"]')?.className).toContain('active');
    expect(back.container.querySelector('#trackStreak')?.getAttribute('aria-selected')).toBe('true');
    expect(fetcher).not.toHaveBeenCalled();
    expect(pushed).not.toHaveBeenCalled();
  });

  it('restores an industry pool only from a valid matching cache and falls back to demo without fetching', () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const demo = createDemo();
    const day = demo.dates.at(-2)!;
    const data = {
      dates: demo.dates,
      prices: {sh000300: demo.prices.sh000300, ti881101: demo.prices.sh512690},
      sectorNames: {ti881101: '测试行业'}
    };
    localStorage.setItem('jianwei.local.daily.2.industry', JSON.stringify({key: 'industry', data}));
    history.replaceState(null, '', '/?pool=industry&date=' + day + '&base=sh000300&span=5&list=movers&view=chart');
    const cached = render(<RotationPage/>);
    expect(cached.container.querySelector('#total')?.textContent).toContain('1 个行业指数');
    expect(cached.container.querySelector('#dateText')?.textContent).toBe(day);
    expect(fetcher).not.toHaveBeenCalled();
    cached.unmount();

    localStorage.removeItem('jianwei.local.daily.2.industry');
    const fallback = render(<RotationPage/>);
    expect(fallback.container.querySelector('#feedName')?.textContent).toBe('示例数据');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('gives radar industry/date deep links priority over saved state without adding history entries', async () => {
    const fetcher = vi.fn();
    vi.stubGlobal('fetch', fetcher);
    const demo = createDemo();
    const day = demo.dates.at(-2)!;
    const data = {
      dates: demo.dates,
      prices: {sh000300: demo.prices.sh000300, ti881101: demo.prices.sh512690},
      sectorNames: {ti881101: '目标行业'}
    };
    localStorage.setItem('jianwei.local.daily.2.industry', JSON.stringify({key: 'industry', data}));
    sessionStorage.setItem(STATE_KEY, JSON.stringify({
      pool: 'etf', date: demo.dates.at(-1), base: 'sh000001', span: 20, q: 2,
      list: 'streak', view: 'rows', scope: 'keepLead'
    }));
    history.replaceState(null, '', '/index.html?industry=ti881101&date=' + day);
    const pushed = vi.spyOn(History.prototype, 'pushState');
    const view = render(<RotationPage/>);
    await waitFor(() => expect((view.container.querySelector('dialog#modal') as HTMLDialogElement).open).toBe(true));
    expect(view.container.querySelector('#modalTitle')?.textContent).toContain('目标行业');
    expect((view.container.querySelector('#date') as HTMLSelectElement).value).toBe(String(demo.dates.indexOf(day)));
    expect(view.container.querySelector('#baseName')?.textContent).toBe('沪深300');
    expect(view.container.querySelector('[data-span="5"]')?.className).toContain('active');
    expect(fetcher).not.toHaveBeenCalled();
    expect(pushed).not.toHaveBeenCalled();
  });

  it('keeps the original #rows entry while restoring compatible saved state', () => {
    sessionStorage.setItem(STATE_KEY, JSON.stringify({
      pool: 'etf', date: '2026-12-08', base: 'sh000300', span: 10, q: 1,
      list: 'roundTrips', view: 'chart', scope: 'keepLead'
    }));
    history.replaceState(null, '', '/#rows');
    const view = render(<RotationPage/>);
    expect(view.container.querySelector('#title')?.textContent).toBe('行业明细');
    expect(view.container.querySelector('#tableView')).not.toBeNull();
    expect(view.container.querySelector('#chart')).toBeNull();
    expect(view.container.querySelector('[data-span="10"]')?.className).toContain('active');
    expect(view.container.querySelector('#summary button[data-q="1"]')?.className).toContain('active');
    expect(view.container.querySelector('#keepLead')?.getAttribute('aria-pressed')).toBe('true');
  });
});

describe('rotation chart labels and comparison controls', () => {
  it('labels 20-day relative strength and 5-day excess axes and renames comparison buttons while keeping accessible names', () => {
    const view = render(<RotationPage/>);
    const chart = view.container.querySelector('#chart svg');
    expect(chart?.textContent).toContain('20日相对强度（%）');
    expect(chart?.textContent).toContain('5日超额（百分点）');
    const spans = [...view.container.querySelectorAll('#spans button')];
    expect(spans.map(button => button.textContent)).toEqual(['对比5日前', '对比10日前', '对比20日前']);
    expect(view.getByRole('button', {name: '近一周'})).toBe(spans[0]);
    expect(view.getByRole('button', {name: '近两周'})).toBe(spans[1]);
    expect(view.getByRole('button', {name: '近一月'})).toBe(spans[2]);
  });
});
