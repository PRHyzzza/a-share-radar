import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventRows } from '../../server/event-rows.ts';

const date = '2026-05-08', cutoff = Date.parse('2026-05-08T04:00:00Z'), day = 86_400_000; // 北京时间 12:00

test('news: 同日精确截止与链接协议', () => {
  const data = { items: [
    { title: 'equal', publish_time_ms: cutoff, jump_url: 'https://a.test/ok' },
    { title: 'late', publish_time_ms: cutoff + 1, jump_url: 'https://a.test/late' },
    { title: 'null', publish_time_ms: null, jump_url: 'https://a.test/null' },
    { title: 'prev', publish_time_ms: cutoff - day, jump_url: 'https://a.test/prev' },
    { title: 'js', publish_time_ms: cutoff - 1, jump_url: 'javascript:alert(1)' },
  ] };
  const rows = eventRows('news', data, '000001.SZ', date, cutoff, cutoff);
  const ok = rows.find(r => r.title.includes('equal'));
  assert.ok(ok);
  assert.equal(ok.published, cutoff);
  assert.equal(ok.url, 'https://a.test/ok');
  assert.ok(!rows.some(r => /late|null|prev/.test(r.title)));
  assert.equal(rows.find(r => r.title === 'js')?.url, null);
});

test('anomaly: 双时间与 hypothesis', () => {
  const data = { items: [
    { tag_name: 'valid', first_publish_time: cutoff - 1000, tag_code_update_time: cutoff, analysis_content: '异动解释' },
    { tag_name: 'first-late', first_publish_time: cutoff + 1, tag_code_update_time: cutoff - 1, analysis_content: '假设' },
    { tag_name: 'tag-late', first_publish_time: cutoff - 1000, tag_code_update_time: cutoff + 1, analysis_content: '假设' },
  ] };
  const rows = eventRows('anomaly', data, '000001.SZ', date, cutoff, cutoff);
  assert.equal(rows.length, 1);
  assert.ok(rows[0]!.title.includes('valid'));
  assert.equal(rows[0]!.hypothesis, true);
});

test('notice: time 仅作游标，观测晚于截止则丢弃', () => {
  const data = { items: [{ date, title: 'notice-ok', time: "1.79E9" }] };
  const rows = eventRows('notice', data, '000001.SZ', date, cutoff, cutoff);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].published, null);
  assert.deepEqual(eventRows('notice', data, '000001.SZ', date, cutoff, cutoff + 1), []);
});

test('dragon: thscode 筛选 range_days 1/3，无发布时间', () => {
  const data = { trade_date: date, board_type: 'all', stock_items: [
    { thscode: '000001.SZ', range_days: 1 }, { thscode: '000001.SZ', range_days: 3 },
    { thscode: '000001.SZ', range_days: 5 }, { thscode: '000002.SZ', range_days: 1 },
  ] };
  const rows = eventRows('dragon', data, '000001.SZ', date, cutoff, cutoff);
  assert.equal(rows.length, 2); assert.ok(rows.every(r => r.published === null));
});

test('重点监控尊重日期区间、代码和观测时点，不展示未来结束日', () => {
  const row = {thscode:'000001.SZ', start_date_ms:cutoff-day, end_date_ms:cutoff+day, monitor_type:3};
  const data = {item:[row, {...row,monitor_type:1,end_date_ms:null}, {...row,thscode:null},
    {...row, start_date_ms:cutoff+day}, {...row,end_date_ms:cutoff-day}, {...row, monitor_type:null}]};
  const rows = eventRows('monitor', data, row.thscode, date, cutoff, cutoff);
  assert.equal(rows.length,2);
  assert.match(JSON.stringify(rows), /重点监控/);
  assert.match(JSON.stringify(rows), /严重异动/);
  assert.doesNotMatch(JSON.stringify(rows), /2026-05-09/);
  assert.deepEqual(eventRows('monitor',data,row.thscode,date,cutoff,cutoff+1),[]);
});

test('龙虎榜不把零和缺值混淆，日期不匹配或数据容器异常时拒绝使用', () => {
  const code = '000001.SZ';
  const data = {trade_date:date,board_type:'all',stock_items:[
    {thscode:code,range_days:1,net_value:0,org_net_value:null},
    {thscode:code,range_days:3,net_value:-320000,org_net_value:50000}]};
  const rows = eventRows('dragon',data,code,date,cutoff,cutoff);
  assert.equal(rows.find(r=>r.title.includes('单日'))!.detail,'净买入 0 万元 · 机构净买入 —');
  assert.equal(rows.find(r=>r.title.includes('3'))!.detail,'净买入 -32 万元 · 机构净买入 5 万元');
  const rounded = eventRows('dragon',{...data,stock_items:[{thscode:code,range_days:1,net_value:123456.78,org_net_value:-12.34}]},code,date,cutoff,cutoff);
  assert.equal(rounded[0].title,'单日榜');
  assert.equal(rounded[0].detail,'净买入 12.35 万元 · 机构净买入 -12.34 元');
  assert.throws(()=>eventRows('dragon',{...data,trade_date:'2026-05-07'},code,date,cutoff,cutoff));
  assert.throws(()=>eventRows('news',{},code,date,cutoff,cutoff));
});
