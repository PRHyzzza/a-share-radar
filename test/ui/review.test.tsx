import {afterEach, expect, it, vi} from 'vitest';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {YesterdayFeedback} from '../../src/components/sentiment/YesterdayFeedback.tsx';
import {RotationPage} from '../../src/pages/RotationPage.tsx';
import {demoFeedback} from '../../src/shared/feedback.ts';
import {createDemoMarket} from '../../src/shared/demo.ts';
import {baseCode, snapshot} from '../../src/shared/rotation.ts';
import {downloadDetailCsv} from '../../src/lib/export.ts';

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('fetches feedback on expansion, rejects wrong date, retries, and clears old rows on revision',async()=>{
  const date='2026-12-25';
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json(demoFeedback('2026-12-24')))
    .mockResolvedValueOnce(Response.json(demoFeedback(date)))
    .mockResolvedValueOnce(Response.json({...demoFeedback(date),sealed:null}));
  vi.stubGlobal('fetch',fetcher);
  const page=render(<YesterdayFeedback date={date} demo={false}/>);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(page.container.querySelector('.yf-toggle')!);
  await page.findByRole('alert');
  fireEvent.click(page.getByText('重试'));
  await page.findByRole('table');
  expect(page.container.querySelectorAll('.yf-stat')).toHaveLength(6);
  expect(fetcher).toHaveBeenLastCalledWith('/api/sentiment/feedback?date='+date,expect.objectContaining({
    method:'POST',headers:{'X-Market-Action':'sync'}
  }));
  fireEvent.click(page.getByRole('tab',{name:'昨炸板'}));
  expect(page.queryByText('今日竞价')).toBeNull();
  fireEvent.click(page.getByRole('tab',{name:'昨涨停'}));
  page.rerender(<YesterdayFeedback date={date} demo={false} revision={12}/>);
  expect(page.queryByRole('table')).toBeNull();
  await waitFor(()=>expect(page.container.querySelector('.yf-unavailable')).not.toBeNull());
  page.rerender(<YesterdayFeedback date={date} demo revision={13}/>);
  expect(page.getByRole('table')).toBeDefined();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it('toggles amount bubbles without altering the historical snapshot and shows details',()=>{
  const {container}=render(<RotationPage/>);
  const bubble=()=>container.querySelector('#chart [data-code="sh512690"][role="button"] circle:last-child')!;
  const before=bubble().getAttribute('r');
  fireEvent.click(container.querySelector('#bubbles')!);
  expect(bubble().getAttribute('r')).not.toEqual(before);
  fireEvent.click(container.querySelector('#previous')!);
  fireEvent.click(bubble());
  expect(container.querySelector('#content')?.textContent).toContain('ETF 自身');
  expect(container.querySelector('#content')?.textContent).toContain('20 日额比');
});

it('exports yuan, not hundreds of millions, with blanks for unavailable ratios',async()=>{
  const data=createDemoMarket();
  const snap=snapshot(data,baseCode,data.dates.length-1,5);
  const row={...snap.rows[0],turnover:123456789,amountRatio:null,amountChange:0,volumeSignal:null};
  const create=vi.spyOn(URL,'createObjectURL').mockReturnValue('blob:test');
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  downloadDetailCsv(snap,[row],'demo',baseCode);
  const blob=create.mock.calls[0][0] as Blob;
  expect((await blob.text()).split('\n')[1]).toMatch(/,123456789\.00,,0\.0000,$/);
});
