import test from 'node:test';
import assert from 'node:assert/strict';
import {daily} from '../../server/providers.ts';
import {makeTape, industryDetail} from '../../server/industry.ts';
import {createServer, type Loader} from '../../server/index.ts';
import {snapshot, baseCode} from '../../src/shared/rotation.ts';
import {createDemo} from '../../src/shared/demo.ts';
import {example} from '../../src/lib/sentiment.ts';
import {plot} from '../../src/lib/charts.ts';

const dates = createDemo().dates.slice(-70);
const at = (time: string) => Date.parse(dates.at(-1) + 'T' + time + ':00+08:00');
const ok = (data: unknown) => ({code: 0, data});

test('Industry catalog, batches, incomplete groups, calendar and chart labels', async () => {
  const sizes: number[] = [];
  const data = await daily('mock', true, async raw => {
    const url = new URL(raw);
    if (url.pathname.endsWith('trading-days'))
      return ok({item: dates.map(date => ({date:date.replaceAll('-', '')}))});
    if (url.pathname.endsWith('ths-index-list')) {
      assert.equal(url.searchParams.get('tag'), 'industry');
      return ok({item:Array.from({length: 17}, (_, i) => ({
        thscode: (881101 + i) + '.TI', name: i ? '行业' + i : 'A&B"<异常>'
      }))});
    }
    assert.equal(url.pathname, '/api/a-share-index/prices/historical-batch');
    const batch = url.searchParams.get('thscodes')!.split(',');
    sizes.push(batch.length);
    return ok({interval: '1d', item: batch.filter(c => c !== '881117.TI').map(thscode => ({
      thscode, item: dates.flatMap((date, i) => thscode === '881116.TI' && i === 64 ? [] :
        [{date_ms: Date.parse(date + 'T00:00:00+08:00'), close_price: 100 + i}])
    }))});
  }, at('15:10'));
  assert.deepEqual(sizes, [10,10,2]);
  assert.equal(data.calendarVerified, true);
  assert.deepEqual(data.dates, dates);
  const snap = snapshot(data, baseCode, 69, 5);
  assert.equal(snap.rows.length, 15);
  assert.deepEqual(snap.missing.map(m => m.code), ['ti881116','ti881117']);
  assert.deepEqual(snap.missing[0].dates, [dates[64]]);
  const svg = plot(snap, 900, 500);
  assert.doesNotMatch(svg, /<异常>|NaN|undefined/);
  assert.match(svg, /A&amp;B&quot;&lt;异常&gt;/);
});

test('Industry member snapshot retains missing rows and never reports partial concentration', async () => {
  const tape = makeTape([
    {thscode:'600001.SH', volume:10, price_change_ratio_pct:4, turnover:100},
    {thscode:'600002.SH', volume:8, price_change_ratio_pct:-2, turnover:300}
  ], example().market!);
  const result = await industryDetail('mock','ti881101',async () => tape, async raw => {
    const url = new URL(raw);
    assert.equal(url.pathname, '/api/a-share-index/constituents/ths-stock-list');
    assert.equal(url.searchParams.get('thscode'), '881101.TI');
    return ok({item:['600001.SH','600002.SH','600003.SH'].map(thscode => ({thscode,name:'示例'}))});
  });
  assert.equal(result.total, 2);
  assert.equal(result.up, 1);
  assert.equal(result.median, 1);
  assert.deepEqual(result.members.map(m => m.turnover), [300,100,null]);
  assert.equal(result.concentration,null);
});

test('Server refresh crosses 15:00 and isolates parameters and partial responses', async t => {
  let clock = at('14:59');
  t.mock.method(Date, 'now', () => clock);
  let loads = 0;
  const app = createServer(new Map<string, Loader>([
    ['fuyao', () => ++loads],
    ['sentiment/pools', () => ++loads],
    ['industry/detail', () => ++loads],
    ['sentiment/history', () => ({warnings:['partial'], loads: ++loads})]
  ]));
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const addr = app.address();
  assert.ok(addr && typeof addr !== 'string');
  const origin = 'http://127.0.0.1:' + addr.port;
  const post = (path: string) => fetch(origin + '/api/' + path, {
    method: 'POST', headers: {origin, 'X-Market-Action':'sync'}
  });
  for (let i=0;i<2;i++) assert.equal(await (await post('fuyao')).json(), 1);
  clock = at('15:01');
  assert.equal(await (await post('fuyao')).json(), 2);
  assert.equal((await post('industry/detail?code=x')).status, 400);
  assert.equal((await post('sentiment/pools?date=2026-02-30&kind=up')).status, 400);
  assert.equal(await (await post('sentiment/pools?kind=up&date=2026-12-08')).json(), 3);
  assert.equal(await (await post('sentiment/pools?date=2026-12-08&kind=up')).json(), 3);
  assert.equal(await (await post('sentiment/pools?date=2026-12-08&kind=down')).json(), 4);
  assert.equal(await (await post('industry/detail?code=ti881101')).json(), 5);
  assert.equal(await (await post('industry/detail?code=ti881102')).json(), 6);
  await post('sentiment/history');
  await post('sentiment/history');
  assert.equal(loads, 8);
});
