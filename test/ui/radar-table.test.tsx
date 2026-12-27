import {describe, expect, it, vi} from 'vitest';
import {fireEvent, render, within} from '@testing-library/react';
import {RadarTable} from '../../src/components/RadarTable.tsx';
import type {RadarMetric, RadarPayload, SectorRow} from '../../src/shared/radar.ts';
import type {LimitBreakStock, LimitUpStock} from '../../src/shared/limit-pools.ts';

const date = '2026-12-25';

const upStock = (thscode: string): LimitUpStock => ({
  thscode, name: thscode, last_price: 10, price_change_ratio_pct: 10, limit_up_time: '09:31',
  limit_up_reason: null, continue_day_text: '首板', continue_day_cnt: 1, seal_money: 1e8, open_times: null
});

const breakStock = (thscode: string): LimitBreakStock => ({
  thscode, name: thscode, last_price: 10, price_change_ratio_pct: 5, open_times: 1, turnover: 1e8
});

const metric = (code: string, excess: number | null): RadarMetric =>
  ({code, date, excess, quadrant: null, amountChange: null});

function payload(): RadarPayload {
  const rows: SectorRow[] = [
    {code: 'ti881101', name: '人工智能', kind: 'industry', up: ['600001.SH', '300004.SZ', '688005.SH'],
      broken: ['300012.SZ'], peak: 4, sealRate: 0.75, delta: 2},
    {code: 'ti881102', name: '半导体', kind: 'industry', up: ['688005.SH'], broken: [], peak: 2,
      sealRate: null, delta: null},
    {code: 'ti881103', name: '银行', kind: 'industry', up: [], broken: ['600011.SH'], peak: null,
      sealRate: 0.5, delta: -1},
    {code: 'ti885001', name: '算力租赁', kind: 'cn_concept', up: ['600001.SH', '300004.SZ'],
      broken: ['002013.SZ'], peak: 5, sealRate: 2 / 3, delta: 3},
    {code: 'ti885002', name: '创新药', kind: 'cn_concept', up: ['000002.SZ'], broken: [], peak: 1,
      sealRate: 1, delta: 0}
  ];
  return {
    date, previous: '2026-12-24', rows,
    up: ['600001.SH', '300004.SZ', '688005.SH', '000002.SZ'].map(upStock),
    broken: ['300012.SZ', '600011.SH', '002013.SZ'].map(breakStock),
    unmatched: {industry: 2, cn_concept: 1},
    warnings: []
  };
}

const metrics = (): Record<string, RadarMetric> => ({
  ti881101: metric('ti881101', 2.345),
  ti881102: metric('ti881102', -0.5),
  ti885001: metric('ti885001', -1.2)
});

const rowCodes = (container: HTMLElement) =>
  [...container.querySelectorAll('tbody tr[data-code]')].map(row => row.getAttribute('data-code'));

const cellsOf = (container: HTMLElement, code: string) =>
  [...container.querySelectorAll(`tr[data-code="${code}"] td`)];

const valuesOf = (cells: Element[]) =>
  cells.slice(1).map(td => td.querySelector('.rt-value, .rt-peak')?.textContent);

describe('RadarTable', () => {
  it('filters by kind, defaults to limit-up count descending and formats metrics', () => {
    const data = payload();
    const view = render(<RadarTable data={data} kind="industry" metrics={metrics()} onSelect={vi.fn()} selected={null} />);
    const {container} = view;
    const table = view.getByRole('table', {name: '2026-12-25 行业板块主线榜单'});

    expect([...table.querySelectorAll('thead th')].map(th => th.textContent?.replace(/[↑↓↕]/g, '')))
      .toEqual(['板块', '涨停', '炸板', '封板率', '最高板', '5日超额', '热度变化']);
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881102', 'ti881103']);
    expect(container.textContent).not.toContain('算力租赁');

    const ai = cellsOf(container, 'ti881101');
    const semi = cellsOf(container, 'ti881102');
    const bank = cellsOf(container, 'ti881103');
    expect(ai[0].textContent).toContain('人工智能');
    expect(ai[0].textContent).toContain('881101.TI');
    expect(valuesOf(ai)).toEqual(['3', '1', '75.0%', '4板', '+2.35', '+2']);
    expect(valuesOf(semi)).toEqual(['1', '0', '—', '2板', '-0.50', '—']);
    expect(valuesOf(bank)).toEqual(['0', '1', '50.0%', '—', '—', '-1']);

    // sealRate is a fraction, excess is already in percentage points.
    expect(ai[5].textContent).not.toContain('235');
    expect(ai[5].classList.contains('rt-pos')).toBe(true);
    expect(semi[5].classList.contains('rt-neg')).toBe(true);
    expect(ai[6].classList.contains('rt-pos')).toBe(true);
    expect(bank[6].classList.contains('rt-neg')).toBe(true);
    expect(ai[4].querySelector('.rt-peak.is-top')?.textContent).toBe('4板');
    expect(semi[4].querySelector('.rt-peak.is-top')).toBeNull();

    const widthOf = (td: Element, selector: string) =>
      parseFloat((td.querySelector(selector) as HTMLElement).style.width);
    expect(widthOf(ai[1], '.rt-bar-up')).toBe(100);
    expect(widthOf(semi[1], '.rt-bar-up')).toBeCloseTo(33.3, 1);
    expect(widthOf(bank[1], '.rt-bar-up')).toBe(0);
    expect(widthOf(ai[5], '.rt-dbar-up')).toBeCloseTo(50, 1);
    expect(widthOf(semi[5], '.rt-dbar-down')).toBeCloseTo(10.7, 1);
    expect(bank[5].querySelector('.rt-dbar-up, .rt-dbar-down')).toBeNull();

    expect(view.getByRole('columnheader', {name: '涨停'}).getAttribute('aria-sort')).toBe('descending');
    expect(view.getByRole('columnheader', {name: '封板率'}).getAttribute('aria-sort')).toBe('none');
    expect(container.querySelector('.rt-date')?.textContent).toContain('2026-12-25');
    expect(container.querySelector('.rt-date')?.textContent).toContain('2026-12-24');

    const text = container.textContent!;
    expect(text).toContain('仅统计当日有涨停或炸板个股的行业板块');
    expect(text).toContain('一只个股可同时归属多个板块');
    expect(text).toContain('共 7 只');
    expect(text).toContain('已有 5 只归入行业板块');
    expect(text).toContain('覆盖率 71.4%');
    expect(text).toContain('未匹配 2 只');
    expect(text).toContain('单位为百分点');
    expect(text).toContain('当前 1 个');
    expect(text).toContain('按需加载');
  });

  it('searches by name or code, trims input and clears filters', () => {
    const {container} = render(
      <RadarTable data={payload()} kind="industry" metrics={metrics()} onSelect={vi.fn()} selected={null} />
    );
    const input = container.querySelector('input[type="search"]') as HTMLInputElement;

    fireEvent.change(input, {target: {value: ' 半导 '}});
    expect(rowCodes(container)).toEqual(['ti881102']);
    expect(container.querySelector('.rt-summary')?.textContent).toBe('匹配 1 / 3 个行业板块');

    fireEvent.change(input, {target: {value: 'TI881103'}});
    expect(rowCodes(container)).toEqual(['ti881103']);

    fireEvent.change(input, {target: {value: '881101'}});
    expect(rowCodes(container)).toEqual(['ti881101']);

    fireEvent.change(input, {target: {value: '不存在'}});
    expect(rowCodes(container)).toEqual([]);
    expect(container.querySelector('.rt-empty')?.textContent).toContain('没有匹配“不存在”的行业板块');
    expect(container.querySelector('.rt-foot')).toBeNull();

    fireEvent.click(within(container).getByRole('button', {name: '清除搜索条件'}));
    expect(input.value).toBe('');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881102', 'ti881103']);
    expect(container.querySelector('.rt-summary')?.textContent).toBe('共 3 个行业板块');

    fireEvent.change(input, {target: {value: '银行'}});
    fireEvent.click(within(container).getByRole('button', {name: '清除搜索'}));
    expect(input.value).toBe('');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881102', 'ti881103']);
  });

  it('sorts on column click, toggles direction and keeps missing values last', () => {
    const view = render(
      <RadarTable data={payload()} kind="industry" metrics={metrics()} onSelect={vi.fn()} selected={null} />
    );
    const {container} = view;
    const header = (name: string) => view.getByRole('columnheader', {name});
    const clickSort = (name: string) => fireEvent.click(within(header(name)).getByRole('button'));

    clickSort('封板率');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881103', 'ti881102']);
    expect(header('封板率').getAttribute('aria-sort')).toBe('descending');
    expect(header('涨停').getAttribute('aria-sort')).toBe('none');
    clickSort('封板率');
    expect(rowCodes(container)).toEqual(['ti881103', 'ti881101', 'ti881102']);
    expect(header('封板率').getAttribute('aria-sort')).toBe('ascending');

    clickSort('5日超额');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881102', 'ti881103']);
    clickSort('5日超额');
    expect(rowCodes(container)).toEqual(['ti881102', 'ti881101', 'ti881103']);

    clickSort('热度变化');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881103', 'ti881102']);
    clickSort('热度变化');
    expect(rowCodes(container)).toEqual(['ti881103', 'ti881101', 'ti881102']);

    clickSort('最高板');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881102', 'ti881103']);
    clickSort('最高板');
    expect(rowCodes(container)).toEqual(['ti881102', 'ti881101', 'ti881103']);

    // Equal break counts fall back to limit-up count.
    clickSort('炸板');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881103', 'ti881102']);
    clickSort('炸板');
    expect(rowCodes(container)).toEqual(['ti881102', 'ti881101', 'ti881103']);

    clickSort('涨停');
    expect(rowCodes(container)).toEqual(['ti881101', 'ti881102', 'ti881103']);
    clickSort('涨停');
    expect(rowCodes(container)).toEqual(['ti881103', 'ti881102', 'ti881101']);
    expect(header('涨停').getAttribute('aria-sort')).toBe('ascending');
  });

  it('paginates, disables edge controls and returns to page one when sorting or searching', () => {
    const rows: SectorRow[] = Array.from({length: 12}, (_, i) => ({
      code: 'ti' + (881000 + i), name: '板块' + String(i + 1).padStart(2, '0'), kind: 'industry',
      up: Array.from({length: 12 - i}, (_, j) => `60${String(i).padStart(2, '0')}${String(j).padStart(2, '0')}.SH`),
      broken: [], peak: 1, sealRate: 1, delta: 0
    }));
    const data: RadarPayload = {
      date, previous: null, rows, up: [], broken: [], unmatched: {industry: 0, cn_concept: 0}, warnings: []
    };
    const view = render(<RadarTable data={data} kind="industry" metrics={{}} onSelect={vi.fn()} selected={null} />);
    const {container} = view;
    const prev = () => view.getByRole('button', {name: '上一页'}) as HTMLButtonElement;
    const next = () => view.getByRole('button', {name: '下一页'}) as HTMLButtonElement;

    expect(rowCodes(container)).toHaveLength(10);
    expect(rowCodes(container)[0]).toBe('ti881000');
    expect(rowCodes(container)[9]).toBe('ti881009');
    expect(container.querySelector('.rt-page')?.textContent).toBe('1 / 2');
    expect(container.querySelector('.rt-range')?.textContent).toBe('第 1–10 条 / 共 12 个板块');
    expect(prev().disabled).toBe(true);
    expect(next().disabled).toBe(false);

    fireEvent.click(next());
    expect(rowCodes(container)).toEqual(['ti881010', 'ti881011']);
    expect(container.querySelector('.rt-page')?.textContent).toBe('2 / 2');
    expect(container.querySelector('.rt-range')?.textContent).toBe('第 11–12 条 / 共 12 个板块');
    expect(prev().disabled).toBe(false);
    expect(next().disabled).toBe(true);
    expect(container.querySelector('tr[data-code="ti881010"] .rt-rank')?.textContent).toBe('11');

    fireEvent.click(prev());
    expect(rowCodes(container)).toHaveLength(10);
    fireEvent.click(next());

    const nameSort = () => within(view.getByRole('columnheader', {name: '板块'})).getByRole('button');
    fireEvent.click(nameSort());
    expect(container.querySelector('.rt-page')?.textContent).toBe('1 / 2');
    expect(rowCodes(container)).toHaveLength(10);
    expect(nameSort().textContent).toContain('↑');
    fireEvent.click(nameSort());
    expect(rowCodes(container)[0]).toBe('ti881011');

    fireEvent.click(next());
    expect(container.querySelector('.rt-page')?.textContent).toBe('2 / 2');
    fireEvent.change(view.getByRole('searchbox', {name: '搜索板块名称或代码'}), {target: {value: '板块12'}});
    expect(rowCodes(container)).toEqual(['ti881011']);
    expect(container.querySelector('.rt-page')?.textContent).toBe('1 / 1');
    expect(prev().disabled).toBe(true);
    expect(next().disabled).toBe(true);
  });

  it('reports the clicked sector row and highlights the selected code', () => {
    const data = payload();
    const onSelect = vi.fn();
    const view = render(
      <RadarTable data={data} kind="cn_concept" metrics={metrics()} onSelect={onSelect} selected="ti885001" />
    );
    const {container} = view;
    expect(rowCodes(container)).toEqual(['ti885001', 'ti885002']);
    const first = container.querySelector<HTMLElement>('tr[data-code="ti885001"]')!;
    const second = container.querySelector<HTMLElement>('tr[data-code="ti885002"]')!;
    expect(first.classList.contains('is-selected')).toBe(true);
    expect(first.getAttribute('aria-current')).toBe('true');
    expect(second.classList.contains('is-selected')).toBe(false);
    expect(second.getAttribute('aria-current')).toBeNull();

    const firstCells = [...first.querySelectorAll('td')];
    expect(firstCells[3].textContent).toBe('66.7%');
    expect(firstCells[5].querySelector('.rt-value')?.textContent).toBe('-1.20');
    expect(firstCells[6].querySelector('.rt-value')?.textContent).toBe('+3');
    const secondCells = [...second.querySelectorAll('td')];
    expect(secondCells[6].querySelector('.rt-value')?.textContent).toBe('0');

    fireEvent.click(second);
    expect(onSelect).toHaveBeenLastCalledWith(data.rows[4]);
    fireEvent.click(within(first).getByRole('button'));
    expect(onSelect).toHaveBeenLastCalledWith(data.rows[3]);
    expect(onSelect).toHaveBeenCalledTimes(2);

    const text = container.textContent!;
    expect(text).toContain('一只个股可同时归属多个板块');
    expect(text).toContain('已有 4 只归入概念板块');
    expect(text).toContain('覆盖率 57.1%');
    expect(text).toContain('未匹配 1 只');
    expect(text).toContain('当前 1 个');
  });

  it('resets search and pagination when kind changes and handles a kind without sectors', () => {
    const data = payload();
    const many: SectorRow[] = Array.from({length: 12}, (_, i) => ({
      code: 'ti' + (881200 + i), name: '制造' + String(i + 1).padStart(2, '0'), kind: 'industry',
      up: [`6${String(i).padStart(5, '0')}.SH`], broken: [], peak: 1, sealRate: 1, delta: 0
    }));
    const mixed: RadarPayload = {...data, rows: [...many, ...data.rows.filter(row => row.kind === 'cn_concept')]};
    const view = render(<RadarTable data={mixed} kind="industry" metrics={metrics()} onSelect={vi.fn()} selected={null} />);
    const {container} = view;
    const input = () => view.getByRole('searchbox', {name: '搜索板块名称或代码'}) as HTMLInputElement;

    expect(container.querySelector('.rt-page')?.textContent).toBe('1 / 2');
    fireEvent.click(view.getByRole('button', {name: '下一页'}));
    expect(container.querySelector('.rt-page')?.textContent).toBe('2 / 2');

    view.rerender(<RadarTable data={mixed} kind="cn_concept" metrics={metrics()} onSelect={vi.fn()} selected={null} />);
    expect(input().value).toBe('');
    expect(rowCodes(container)).toEqual(['ti885001', 'ti885002']);
    expect(container.querySelector('.rt-page')?.textContent).toBe('1 / 1');
    expect(container.querySelector('.rt-summary')?.textContent).toBe('共 2 个概念板块');

    view.rerender(<RadarTable data={mixed} kind="industry" metrics={metrics()} onSelect={vi.fn()} selected={null} />);
    expect(rowCodes(container)).toHaveLength(10);
    expect(container.querySelector('.rt-page')?.textContent).toBe('1 / 2');

    fireEvent.change(input(), {target: {value: '制造'}});
    expect(rowCodes(container)).toHaveLength(10);
    view.rerender(<RadarTable data={mixed} kind="cn_concept" metrics={metrics()} onSelect={vi.fn()} selected={null} />);
    expect(input().value).toBe('');
    expect(rowCodes(container)).toEqual(['ti885001', 'ti885002']);

    const bare: RadarPayload = {...mixed, rows: mixed.rows.filter(row => row.kind === 'industry')};
    view.rerender(<RadarTable data={bare} kind="cn_concept" metrics={metrics()} onSelect={vi.fn()} selected={null} />);
    expect(rowCodes(container)).toEqual([]);
    expect(container.querySelector('.rt-empty')?.textContent).toContain('当日暂无有涨停或炸板的概念板块');
    expect(container.querySelector('.rt-foot')).toBeNull();
    expect(container.querySelector('.rt-summary')?.textContent).toBe('共 0 个概念板块');
  });
});
