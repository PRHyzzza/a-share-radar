import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, screen} from '@testing-library/react';
import {StylePage} from '../../src/pages/StylePage.tsx';
import {styleNames} from '../../src/shared/style-data.ts';

afterEach(() => vi.unstubAllGlobals());

it('shows both falling indices, changes the winner across periods and navigates locally', async () => {
  const dates = ['2026-12-18','2026-12-21','2026-12-22','2026-12-23','2026-12-24','2026-12-25'];
  const prices = Object.fromEntries(Object.keys(styleNames).map(code => [code, dates.map(() => 100)]));
  prices['000015.SH'] = [100, 99, 96, 94, 99, 97];
  prices['000993.SH'] = [100, 97, 93, 90, 88, 90];
  const fetcher = vi.fn(async () => Response.json({dates, prices}));
  vi.stubGlobal('fetch', fetcher);
  render(<StylePage/>);
  expect(await screen.findByText('红利占优')).toBeTruthy();
  expect(screen.getByText('7.00 个百分点')).toBeTruthy();
  fireEvent.click(screen.getByText('1 日'));
  expect(screen.getByText('科技占优')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('上一交易日'));
  expect(screen.getByText('红利占优')).toBeTruthy();
  fireEvent.click(screen.getByText('价值与成长'));
  expect(screen.getByText('价值与成长 · 强弱变化')).toBeTruthy();
  fireEvent.click(screen.getByText('60 日'));
  expect(screen.getAllByText('数据不足')).toHaveLength(3);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
