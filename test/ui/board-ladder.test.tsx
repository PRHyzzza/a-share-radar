import {afterEach, it, expect, vi} from 'vitest';
import {fireEvent, render, waitFor} from '@testing-library/react';
import {BoardLadder} from '../../src/components/sentiment/BoardLadder.tsx';

afterEach(() => { vi.unstubAllGlobals(); });

it('bounds busy tier previews but retains every stock in the detail table', async () => {
  const stocks = Array.from({length:30}, (_,i) => ({code:`600${String(i).padStart(3,'0')}.SH`,name:`Stock ${i+1}`,level:2,next:null}));
  const payload = {timestamp:Date.parse('2026-12-25T15:00:00+08:00'),days:[
    {date:'2026-12-25',stocks:[...stocks,{code:'000001.SZ',name:'Tier 3',level:3,next:null}]},
    {date:'2026-12-24',stocks:[{code:'000002.SZ',name:'Previous',level:2,next:true}]}
  ]};
  const fetcher = vi.fn(async () => Response.json(payload));
  vi.stubGlobal('fetch',fetcher);
  const view = render(<BoardLadder demo={false}/>);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(view.container.querySelector('.bl-toggle')!);
  await waitFor(() => expect(view.container.querySelector('.bl-matrix')).not.toBeNull());
  const tier2 = view.getByRole('rowheader',{name:'2板'}).closest('tr')!;
  const tier3 = view.getByRole('rowheader',{name:'3板'}).closest('tr')!;
  const busy = tier2.querySelectorAll('.bl-cell')[0];
  expect(busy.querySelectorAll('.bl-pill')).toHaveLength(3);
  expect(busy.querySelector('.bl-more')?.textContent).toContain('27');
  expect(busy.querySelector('.bl-cell-count')?.textContent).toContain('30');
  expect(tier3.querySelectorAll('.bl-pill')).toHaveLength(1);
  fireEvent.click(busy.querySelector('button')!);
  expect(view.container.querySelectorAll('.bl-detail-table tbody tr')).toHaveLength(30);
  expect(view.container.querySelector('.bl-detail-table')?.textContent).toContain('Stock 30');
});
