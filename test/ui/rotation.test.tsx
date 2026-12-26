import {describe, expect, it} from 'vitest';
import {fireEvent, render} from '@testing-library/react';
import {RotationPage} from '../../src/pages/RotationPage.tsx';

describe('RotationPage', () => {
  it('renders the demo snapshot with chart, quadrant counts, movers and index tiles', () => {
    const {container} = render(<RotationPage />);
    expect(container.querySelector('#title')?.textContent).toBe('行业轮动象限图');
    expect(container.querySelector('#total')?.textContent).toBe('21 个行业 ETF');
    expect(container.querySelector('#dateText')?.textContent).toBe('2026-12-08');
    expect(container.querySelector('#chart svg')).not.toBeNull();
    expect(container.querySelectorAll('#chart .sector[role="button"]').length).toBe(21);
    const movers = [...container.querySelectorAll('#movers .mover')];
    expect(movers.length).toBe(6);
    expect(movers[0].textContent).toContain('白酒');
    const summary = [...container.querySelectorAll('#summary button strong')].map(el => el.textContent);
    expect(summary).toEqual(['6', '4', '3', '8']);
    expect(container.querySelectorAll('#tiles .tile').length).toBe(4);
    expect(container.querySelector('#feedName')?.textContent).toBe('示例数据');
    expect(container.querySelector('#note')?.textContent).toContain('示例数据');
  });

  it('switches to the rows view, filters, sorts and opens a detail dialog', () => {
    const {container} = render(<RotationPage />);
    fireEvent.click(container.querySelector('#navRows')!);
    expect(container.querySelector('#title')?.textContent).toBe('行业明细');
    expect(container.querySelector('#tableView')).not.toBeNull();
    expect(container.querySelector('#chart')).toBeNull();
    expect(container.querySelectorAll('#body tr').length).toBe(21);

    fireEvent.click(container.querySelector('#changes')!);
    expect(container.querySelectorAll('#body tr').length).toBe(10);
    expect(container.querySelector('#found')?.textContent).toBe('共 10 个行业');
    expect(container.querySelector('#columns button[data-sort="x"]')?.textContent).toContain('↓');

    fireEvent.click(container.querySelector('#all')!);
    expect(container.querySelectorAll('#body tr').length).toBe(21);
    const input = container.querySelector('#query') as HTMLInputElement;
    fireEvent.change(input, {target: {value: '白酒'}});
    expect(container.querySelectorAll('#body tr').length).toBe(1);
    expect(container.querySelector('#body tr')?.textContent).toContain('白酒');

    fireEvent.click(container.querySelector('#body tr')!);
    const dialog = container.querySelector('dialog#modal') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(container.querySelector('#modalTitle')?.textContent).toBe('白酒 · 512690.SH');
    expect(container.querySelector('#content svg.detail-plot')).not.toBeNull();

    fireEvent.click(container.querySelector('#dismiss')!);
    expect(dialog.open).toBe(false);
  });

  it('filters industries by quadrant and switches the benchmark from a tile', () => {
    const {container} = render(<RotationPage />);
    const lead = container.querySelector('#summary button[data-q="0"]') as HTMLButtonElement;
    fireEvent.click(lead);
    expect(lead.className).toContain('active');
    // Filtered-out quadrants are dimmed via the SVG opacity attribute.
    expect(container.querySelectorAll('#chart .sector[opacity="0.12"]').length).toBeGreaterThan(0);
    expect(container.querySelector('#chart .sector[data-code="sh512690"][opacity="1"]')).not.toBeNull();
    fireEvent.click(lead);
    expect(container.querySelectorAll('#chart .sector[opacity="0.12"]').length).toBe(0);

    fireEvent.click(container.querySelector('#tiles .tile[data-base="sh000001"]')!);
    expect(container.querySelector('#baseName')?.textContent).toBe('上证指数');
    expect(container.querySelector('#toast')?.textContent).toBe('比较基准已切换为上证指数');
  });

  it('opens the data source dialog and switches to demo from a stale cache', () => {
    localStorage.setItem('jianwei.local.daily.1', JSON.stringify({key: 'demo', data: {dates: [], prices: {}}}));
    const {container} = render(<RotationPage />);
    expect(container.querySelector('#feedName')?.textContent).toBe('示例数据');
    fireEvent.click(container.querySelector('#source')!);
    const dialog = container.querySelector('dialog#modal') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(container.querySelector('#modalTitle')?.textContent).toBe('数据来源');
    expect(container.querySelectorAll('[data-source]').length).toBe(4);
    fireEvent.click(container.querySelector('#dismiss')!);
    expect(dialog.open).toBe(false);
  });
});
